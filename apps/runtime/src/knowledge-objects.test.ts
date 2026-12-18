/** 结构化知识执行回归；隔离原文、真实MCP和共享内核验证证据、对象、派生映射及同输入恢复，不调用外部模型。 */
import type { GeneratedAsset } from './agent-execution.js';
import { once } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, mkdir, readFile, writeFile, rm, cp, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { parseAsset } from '@code2knowledge/kernel';
import { knowledgeTool, type KnowledgeWorkspace } from './knowledge-workspace.js';
import { sourceLines } from './knowledge-lines.js';
import { verifyExecutionEvidence, knowledgeZip } from './analysis-agent.js';
import { checkObjects } from './knowledge-objects.js';
import { evidenceRegistry, resolveEvidence } from './knowledge-evidence.js';
import { restoreDraft, saveDraft } from './knowledge-resume.js';
import { currentAgentTask, withAgentTask } from './agent-task-context.js';
import { readSkillBytes } from './skill-adapter.js';
/** @param root 独立测试根 @returns 使用固定fixture来源、单文件源码和既有Skill资产的工作区；不读取用户仓库 */
async function workspaceAt(root: string): Promise<KnowledgeWorkspace> {
  const output = join(root, 'output');
  await cp(resolve('../../verification/fixtures/skill-2.0'), output, { recursive: true });
  const materials = join(root, 'materials');
  await mkdir(join(materials, 'code/fixture-core'), { recursive: true });
  await writeFile(
    join(materials, 'code/fixture-core/refund.js'),
    'export function refund() { return 1; }\r\n',
  );
  const outputs: string[] = [];
  /** @param relative 授权资产子目录 @returns 收集固定业务文件，维护文件不可供模型写入 */
  async function collect(relative: string): Promise<void> {
    for (const entry of await readdir(join(output, relative), { withFileTypes: true })) {
      const path = relative + '/' + entry.name;
      if (entry.isDirectory()) await collect(path);
      else outputs.push(path);
    }
  }
  for (const directory of ['domains', 'graph', 'mappings']) await collect(directory);
  return {
    materials,
    output,
    outputs,
    paths: ['code/fixture-core/refund.js'],
    reads: join(root, 'reads'),
    sources: [
      {
        kind: 'code',
        repository: 'fixture-core',
        commit: 'a'.repeat(40),
        documentId: '',
        path: '',
      },
    ],
  };
}
await test('CRLF、末尾换行、空文件共用行号；不登记越界或空文件证据', async () => {
  assert.deepEqual(sourceLines('a\r\nb\r\n'), ['a', 'b']);
  assert.deepEqual(sourceLines(''), []);
  assert.deepEqual(sourceLines('\n'), ['']);
  const root = await mkdtemp(join(tmpdir(), 'c2k-objects-'));
  try {
    const workspace = await workspaceAt(root);
    const read = JSON.parse(
      await knowledgeTool(workspace, 'read_file', { path: workspace.paths[0], lineCount: 1000 }),
    );
    assert.equal(read.totalLines, 1);
    assert.deepEqual(read.evidence.evidence.lines, [1, 1]);
    await assert.rejects(
      knowledgeTool(workspace, 'read_file', { path: workspace.paths[0], startLine: 2 }),
      /实际1行/,
    );
    await writeFile(join(workspace.materials, workspace.paths[0]!), '');
    await assert.rejects(
      knowledgeTool(workspace, 'read_file', { path: workspace.paths[0] }),
      /实际0行/,
    );
    assert.equal((await evidenceRegistry(workspace)).size, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
await test('登记证据驱动对象修复和映射派生，拒绝伪造行号与ID归属，最终ZIP通过真实内核', async () => {
  const root = await mkdtemp(join(tmpdir(), 'c2k-objects-'));
  try {
    const workspace = await workspaceAt(root);
    const read = JSON.parse(
      await knowledgeTool(workspace, 'read_file', { path: workspace.paths[0] }),
    );
    const path = 'domains/capabilities.yaml';
    const value = parseAsset(path, await readFile(join(workspace.output, path), 'utf8')).value;
    const claim = (value.capabilities as Record<string, unknown>[])[0]!;
    const original = structuredClone(claim);
    claim.evidence = [
      {
        evidence_id: read.evidence.id,
        supports: '合成原文实现退款',
        symbol: 'refund',
        node_id: 'FUNC:fixture-core:refund',
      },
    ];
    const result = JSON.parse(
      await knowledgeTool(workspace, 'write_object', {
        path,
        collection: 'capabilities',
        object: claim,
      }),
    );
    assert.equal(result.valid, true);
    await assert.rejects(
      knowledgeTool(workspace, 'write_object', {
        path,
        collection: 'capabilities',
        object: original,
      }),
      /evidence_id/,
    );
    await assert.rejects(
      knowledgeTool(workspace, 'write_object', {
        path: 'domains/claims.yaml',
        collection: 'claims',
        object: claim,
      }),
      /归属/,
    );
    await assert.rejects(
      knowledgeTool(workspace, 'write_asset', { path, content: 'invalid' }),
      /write_object/,
    );
    claim.evidence = [
      { evidence_id: read.evidence.id, supports: '不得覆盖', symbol: 'refund', lines: [1, 99] },
    ];
    await assert.rejects(
      knowledgeTool(workspace, 'write_object', { path, collection: 'capabilities', object: claim }),
      /不可覆盖/,
    );
    const mapping = JSON.parse(
      await knowledgeTool(workspace, 'read_asset', { path: 'mappings/refund.mapping.yaml' }),
    );
    const mapped = parseAsset('mappings/refund.mapping.yaml', mapping.content).value;
    assert.equal(
      (mapped.capability_mappings as Record<string, unknown>[])[0]!.capability_id,
      original.id,
    );
    assert.equal((await checkObjects(workspace)).valid, true);
    const all: GeneratedAsset[] = [];
    /** @param relative 当前固定资产目录 @returns 收集供真实ZIP及执行证据校验的隔离资产 */
    async function collect(relative = ''): Promise<void> {
      for (const entry of await readdir(join(workspace.output, relative), {
        withFileTypes: true,
      })) {
        const path = relative ? relative + '/' + entry.name : entry.name;
        if (entry.isDirectory()) await collect(path);
        else all.push({ path, content: await readFile(join(workspace.output, path), 'utf8') });
      }
    }
    await collect();
    const bundle = await readSkillBytes(await knowledgeZip(all));
    await verifyExecutionEvidence(bundle.files, root, [
      { path: workspace.paths[0]!, start: 1, end: 1 },
    ]);
    // 直接构造错误证据，确保定位携带资产字段和实际行数，不能仅剩固定问题码。
    const broken = parseAsset(path, await readFile(join(workspace.output, path), 'utf8')).value;
    const brokenClaim = (broken.capabilities as Record<string, unknown>[])[0]!;
    (brokenClaim.evidence as Record<string, unknown>[])[0]!.lines = [1, 2];
    await assert.rejects(
      verifyExecutionEvidence([{ path, content: JSON.stringify(broken), sha256: '' }], root, [
        { path: workspace.paths[0]!, start: 1, end: 1 },
      ]),
      (error) =>
        error instanceof Error &&
        error.message.includes('actualLineCount') &&
        error.message.includes('$.capabilities[0].evidence[0]'),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
await test('同来源同身份恢复对象和阅读登记，来源或身份变化不复用；恢复后仍执行严格校验', async () => {
  const root = await mkdtemp(join(tmpdir(), 'c2k-resume-'));
  try {
    await withAgentTask(async () => {
      const task = currentAgentTask()!;
      task.identityFingerprint = 'test-identity';
      task.checkpoint = { directory: join(root, 'cache'), fingerprint: 'source-version-1' };
      const workspace = await workspaceAt(join(root, 'first'));
      assert.equal(await restoreDraft(workspace, 'fixed-input'), false);
      await knowledgeTool(workspace, 'read_file', { path: workspace.paths[0] });
      await saveDraft(workspace);
      const next = await workspaceAt(join(root, 'next'));
      assert.equal(await restoreDraft(next, 'fixed-input'), true);
      assert.equal((await evidenceRegistry(next)).size, 1);
      assert.equal((await checkObjects(next)).valid, true);
      task.identityFingerprint = 'other-identity';
      assert.equal(await restoreDraft(next, 'fixed-input'), false);
      task.identityFingerprint = 'test-identity';
      assert.equal(await restoreDraft(next, 'changed-source'), false);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test('真实MCP并发对象写入串行落盘，返回具体参数错误而不回传宿主异常', async () => {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const { fileURLToPath } = await import('node:url');
  const root = await mkdtemp(join(tmpdir(), 'c2k-object-mcp-'));
  const client = new Client({ name: 'object-acceptance', version: '1.0.0' });
  try {
    const workspace = await workspaceAt(root);
    const manifest = join(root, 'workspace.json');
    await writeFile(manifest, JSON.stringify(workspace));
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL('./knowledge-mcp.js', import.meta.url)), manifest],
        stderr: 'pipe',
      }),
    );
    const read = await client.callTool({
      name: 'read_file',
      arguments: { path: workspace.paths[0] },
    });
    const registered = JSON.parse(String((read.content as Record<string, unknown>[])[0]!.text))
      .evidence.id;
    const asset = parseAsset(
      'domains/claims.yaml',
      await readFile(join(workspace.output, 'domains/claims.yaml'), 'utf8'),
    ).value;
    const template = (asset.claims as Record<string, unknown>[])[0]!;
    const results = await Promise.all(
      ['one', 'two'].map((suffix) =>
        client.callTool({
          name: 'write_object',
          arguments: {
            path: 'domains/claims.yaml',
            collection: 'claims',
            object: {
              ...template,
              id: 'CLAIM:refund:' + suffix,
              evidence: [{ evidence_id: registered, supports: '合成代码依据', symbol: 'refund' }],
            },
          },
        }),
      ),
    );
    assert.ok(results.every((result) => !result.isError));
    const updated = parseAsset(
      'domains/claims.yaml',
      await readFile(join(workspace.output, 'domains/claims.yaml'), 'utf8'),
    ).value;
    assert.ok(
      (updated.claims as Record<string, unknown>[]).some(
        (claim) => claim.id === 'CLAIM:refund:one',
      ),
    );
    assert.ok(
      (updated.claims as Record<string, unknown>[]).some(
        (claim) => claim.id === 'CLAIM:refund:two',
      ),
    );
    const rejected = await client.callTool({
      name: 'write_object',
      arguments: {
        path: 'domains/claims.yaml',
        collection: 'claims',
        object: {
          ...template,
          id: 'CLAIM:refund:forged',
          evidence: [{ evidence_id: 'EV:unknown', supports: '伪造' }],
        },
      },
    });
    assert.equal(rejected.isError, true);
    assert.match(JSON.stringify(rejected), /证据ID未登记/);
    const escaped = await client.callTool({
      name: 'read_asset',
      arguments: { path: '../workspace.json' },
    });
    assert.equal(escaped.isError, true);
    assert.equal(JSON.stringify(escaped).includes(root), false);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});

await test('同文件不同符号不混用节点，入口仅保留显式声明；悬空图端点不能通过', async () => {
  const root = await mkdtemp(join(tmpdir(), 'c2k-refs-'));
  try {
    const workspace = await workspaceAt(root);
    const read = JSON.parse(
      await knowledgeTool(workspace, 'read_file', { path: workspace.paths[0] }),
    );
    const asset = JSON.parse(
      await knowledgeTool(workspace, 'read_asset', { path: 'domains/capabilities.yaml' }),
    );
    const claim = (
      parseAsset('domains/capabilities.yaml', asset.content).value.capabilities as Record<
        string,
        unknown
      >[]
    )[0]!;
    claim.entry_points = [];
    await knowledgeTool(workspace, 'write_object', {
      path: 'domains/capabilities.yaml',
      collection: 'capabilities',
      object: claim,
    });
    const mapped = JSON.parse(
      await knowledgeTool(workspace, 'read_asset', { path: 'mappings/refund.mapping.yaml' }),
    );
    assert.deepEqual(
      parseAsset('mappings/refund.mapping.yaml', mapped.content).value.entry_points,
      [],
    );
    const graphPath = 'graph/curated/refund.graph.yaml';
    const invalid = {
      id: 'EDGE:fixture:missing',
      from: 'FUNC:fixture-core:refund',
      to: 'FUNC:fixture-core:missing',
      rel: 'calls',
      status: 'VERIFIED',
      evidence: [
        {
          evidence_id: read.evidence.id,
          supports: '合成关系',
          symbol: 'refund',
          node_id: 'FUNC:fixture-core:refund',
        },
      ],
    };
    const checked = JSON.parse(
      await knowledgeTool(workspace, 'write_object', {
        path: graphPath,
        collection: 'edges',
        object: invalid,
      }),
    );
    assert.equal(checked.valid, false);
    assert.match(JSON.stringify(checked.issues), /图谱关系引用不存在的节点/);
    const before = await readFile(join(workspace.output, 'domains/capabilities.yaml'), 'utf8');
    await assert.rejects(
      knowledgeTool(workspace, 'write_object', {
        path: 'domains/capabilities.yaml',
        collection: 'capabilities',
        object: { ...claim, evidence: [null] },
      }),
      /null/,
    );
    assert.equal(
      await readFile(join(workspace.output, 'domains/capabilities.yaml'), 'utf8'),
      before,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test('草稿读取回投证据ID可直接修改，实际文件清单或正文变化不复用', async () => {
  const root = await mkdtemp(join(tmpdir(), 'c2k-resume-range-'));
  try {
    await withAgentTask(async () => {
      const task = currentAgentTask()!;
      task.identityFingerprint = 'same-identity';
      task.checkpoint = { directory: join(root, 'cache'), fingerprint: 'same-source' };
      const workspace = await workspaceAt(join(root, 'first'));
      await restoreDraft(workspace, 'same-scope');
      await knowledgeTool(workspace, 'read_file', { path: workspace.paths[0] });
      await saveDraft(workspace);
      const next = await workspaceAt(join(root, 'next'));
      assert.equal(await restoreDraft(next, 'same-scope'), true);
      const read = JSON.parse(
        await knowledgeTool(next, 'read_asset', { path: 'domains/capabilities.yaml' }),
      );
      const claim = (
        parseAsset('domains/capabilities.yaml', read.content).value.capabilities as Record<
          string,
          unknown
        >[]
      )[0]!;
      assert.ok((claim.evidence as Record<string, unknown>[])[0]!.evidence_id);
      const before = await readFile(next.reads, 'utf8');
      claim.name = '局部修改';
      await knowledgeTool(next, 'write_object', {
        path: 'domains/capabilities.yaml',
        collection: 'capabilities',
        object: claim,
      });
      assert.equal(await readFile(next.reads, 'utf8'), before);
      await writeFile(join(next.materials, next.paths[0]!), 'changed\n');
      assert.equal(await restoreDraft(next, 'same-scope'), false);
      next.paths = [];
      assert.equal(await restoreDraft(next, 'same-scope'), false);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test('多仓库与转换资料的证据独立登记，保留各自固定版本和定位', async () => {
  const root = await mkdtemp(join(tmpdir(), 'c2k-evidence-multi-'));
  try {
    const workspace = await workspaceAt(root);
    await mkdir(join(workspace.materials, 'code/second'), { recursive: true });
    await mkdir(join(workspace.materials, 'documents'), { recursive: true });
    await writeFile(join(workspace.materials, 'code/second/pay.ts'), 'export const pay = 1;\n');
    await writeFile(join(workspace.materials, 'documents/spec.md'), '支付业务规则\n确认后支付\n');
    workspace.paths.push('code/second/pay.ts', 'documents/spec.md');
    workspace.sources!.push(
      { kind: 'code', repository: 'second', commit: 'b'.repeat(40), documentId: '', path: '' },
      {
        kind: 'document',
        repository: '',
        commit: 'c'.repeat(64),
        documentId: 'spec',
        path: '业务说明.pdf',
        materialPath: 'documents/spec.md',
      },
    );
    const ids: string[] = [];
    for (const path of workspace.paths) {
      const result = JSON.parse(await knowledgeTool(workspace, 'read_file', { path }));
      ids.push(result.evidence.id);
    }
    assert.equal(new Set(ids).size, 3);
    const registry = await evidenceRegistry(workspace);
    const resolved = resolveEvidence(
      ids.map((id) => ({ evidence_id: id, supports: '固定来源支持支付规则', symbol: 'pay' })),
      registry,
    ) as Record<string, unknown>[];
    assert.equal(resolved[0]!.repository, 'fixture-core');
    assert.equal(resolved[1]!.repository, 'second');
    assert.equal(resolved[1]!.commit, 'b'.repeat(40));
    assert.equal(resolved[2]!.document_id, 'spec');
    assert.equal(resolved[2]!.sha256, 'c'.repeat(64));
    assert.equal(resolved[2]!.locator, '转换文本第1-2行');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test('已审核包增量合并：未改的证据在新提交重读，旧审核不沿用，未受影响对象不能覆盖，旧证据阻断发布', async () => {
  const { seedIncremental } = await import('./incremental-merge.js');
  const { confirmAsset } = await import('./review-assets.js');
  const root = await mkdtemp(join(tmpdir(), 'c2k-delta-'));
  try {
    const ws = await workspaceAt(root);
    const previous = [];
    for (const path of [...ws.outputs, 'rules/maintenance.yaml', 'ontology/types.yaml']) {
      const content = await readFile(join(ws.output, path), 'utf8');
      previous.push({
        path,
        content: ws.outputs.includes(path)
          ? confirmAsset(
              { path, content, sha256: '' },
              { reviewer: 'human', reviewed_at: '2026-12-01T00:00:00Z', basis: '测试审核' },
            )
          : content,
      });
      await writeFile(join(ws.output, path), content.replaceAll('a'.repeat(40), 'b'.repeat(40)));
    }
    const delta = {
      archive: (await knowledgeZip(previous)).toString('base64'),
      base: { 'fixture-core': 'a'.repeat(40) },
      targets: { 'fixture-core': 'b'.repeat(40) },
    };
    ws.sources![0]!.commit = 'b'.repeat(40);
    await seedIncremental(ws, delta, [{ kind: 'A', path: 'fixture-core/new.ts' }]);
    assert.equal((await checkObjects(ws)).valid, true);
    const content = await readFile(join(ws.output, 'domains/rules.yaml'), 'utf8');
    assert.ok(
      content.includes('金额为正') &&
        content.includes('b'.repeat(40)) &&
        !content.includes('confirmed'),
    );
    assert.equal((await evidenceRegistry(ws)).size, 1);
    await assert.rejects(
      knowledgeTool(ws, 'write_object', {
        path: 'domains/rules.yaml',
        collection: 'rules',
        object: { id: 'RULE:refund:positive', remove: true },
      }),
      /未命中/,
    );
    await seedIncremental(ws, delta, [{ kind: 'M', path: 'fixture-core/refund.js' }]);
    assert.ok(ws.delta?.impacted.includes('RULE:refund:positive'));
    assert.equal((await checkObjects(ws)).valid, false);
    await knowledgeTool(ws, 'write_object', {
      path: 'domains/rules.yaml',
      collection: 'rules',
      object: { id: 'RULE:refund:positive', remove: true },
    });
    assert.deepEqual(
      parseAsset(
        'domains/rules.yaml',
        await readFile(join(ws.output, 'domains/rules.yaml'), 'utf8'),
      ).value.rules,
      [],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

await test('设备工作进程用真实Git差异更新已审核包：模拟Agent读取新增文件、追加对象并保留原规则', async () => {
  const { confirmAsset } = await import('./review-assets.js');
  const { claudeSdkFixture } = await import('./claude-sdk-fixture.test.js');
  const { execFileSync, fork } = await import('node:child_process');
  const { randomUUID } = await import('node:crypto');
  const root = await mkdtemp(join(tmpdir(), 'c2k-delta-worker-'));
  try {
    const ws = await workspaceAt(root);
    const alias = 'fixture-core',
      repository = await realpath(join(ws.materials, 'code', alias));
    /** @param args 测试仓库操作参数 @returns 本机隔离Git输出 */
    function git(...args: string[]): string {
      return execFileSync(
        'git',
        [
          '-C',
          repository,
          '-c',
          'user.name=Test',
          '-c',
          'user.email=test@example.invalid',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { encoding: 'utf8' },
      ).trim();
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('commit', '-qm', 'initial');
    const base = git('rev-parse', 'HEAD');
    await writeFile(join(repository, 'new.ts'), 'export const added = true;\n');
    git('add', '.');
    git('commit', '-qm', 'add');
    const target = git('rev-parse', 'HEAD');
    const previous = [];
    for (const path of [...ws.outputs, 'rules/maintenance.yaml', 'ontology/types.yaml']) {
      const content = (await readFile(join(ws.output, path), 'utf8')).replaceAll(
        'a'.repeat(40),
        base,
      );
      previous.push({
        path,
        content: ws.outputs.includes(path)
          ? confirmAsset(
              { path, content, sha256: '' },
              { reviewer: 'human', reviewed_at: '2026-12-01T00:00:00Z', basis: '历史审核依据' },
            )
          : content,
      });
    }
    const archive = await knowledgeZip(previous);
    assert.ok((await readSkillBytes(archive)).files.some((f) => f.content.includes('confirmed')));
    const directory = join(root, 'job'),
      executable = join(root, 'claude-fixture'),
      secretFile = join(root, 'key');
    await mkdir(directory);
    await writeFile(secretFile, 'synthetic-dedicated-key', { mode: 0o600 });
    await writeFile(
      executable,
      claudeSdkFixture(`#!${process.execPath}
if(process.argv.includes('--version')){console.log('2.1.270 (Claude Code)');process.exit(0)}
process.stdin.on('end',async()=>{
 const fs=require('node:fs'),{knowledgeTool}=await import(${JSON.stringify(new URL('./knowledge-workspace.js', import.meta.url).href)});
 const ws=JSON.parse(fs.readFileSync(process.env.C2K_KNOWLEDGE_WORKSPACE,'utf8'));
 if(ws.resumePath || !(await knowledgeTool(ws,'list_files',{changesOnly:true})).includes('new.ts'))process.exit(4);
 await knowledgeTool(ws,'read_file',{path:'code/fixture-core/new.ts'});
 const path='domains/claims.yaml';const claim=JSON.parse(JSON.parse(await knowledgeTool(ws,'read_asset',{path})).content).claims[0];
 await knowledgeTool(ws,'write_object',{path,collection:'claims',object:{...claim,id:'CLAIM:refund:added',name:'新增开关的生产使用情况待确认'}});
 console.log('已完成增量分析');
});`),
      { mode: 0o700 },
    );
    const sourceId = randomUUID(),
      input = join(directory, 'analysis.json');
    await writeFile(
      input,
      JSON.stringify({
        directory,
        profile: {
          executable,
          version: '2.1.270',
          endpoint: 'http://127.0.0.1:1',
          model: 'synthetic-only',
          secretFile,
        },
        permits: [
          {
            sourceId,
            code: {
              sourceId,
              deviceId: randomUUID(),
              server: 'http://127.0.0.1:1',
              revision: 0,
              repository,
            },
          },
        ],
        lease: {
          available: true,
          agentId: 'claude',
          taskId: randomUUID(),
          attemptId: randomUUID(),
          leaseId: randomUUID(),
          fence: 1,
          sourceId,
          sourceRevision: 0,
          branch: 'main',
          product: 'fixture',
          domain: 'refund',
          scope: '增量回归',
          documentsChoice: 'NONE',
          sources: [
            {
              sourceId,
              revision: 0,
              alias,
              kind: 'REPOSITORY',
              branch: 'main',
              locator: 'https://example.invalid/repo.git',
              directorySelectionId: '',
              paths: [],
            },
          ],
          incremental: {
            base: { [alias]: base },
            targets: { [alias]: target },
            archive: archive.toString('base64'),
          },
        },
      }),
      { mode: 0o600 },
    );
    const child = fork(new URL('./analysis-worker.js', import.meta.url), [input], {
      silent: true,
      execArgv: [],
    });
    const messages: unknown[] = [];
    child.on('message', (message) =>
      messages.push(
        typeof message === 'object' &&
          message &&
          'data' in message &&
          typeof message.data === 'string'
          ? Buffer.from(message.data, 'base64').toString()
          : message,
      ),
    );
    const [code] = await once(child, 'close');
    assert.equal(code, 0, JSON.stringify(messages).slice(-1800));
    const result = await readSkillBytes(await readFile(join(directory, 'result.zip')));
    const text = result.files.map((f) => f.content).join('\n');
    for (const value of ['金额为正', 'CLAIM:refund:risk', 'CLAIM:refund:added', target, 'pending'])
      assert.ok(text.includes(value), value);
    for (const value of [base, 'confirmed', '历史审核依据'])
      assert.ok(!text.includes(value), value);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
