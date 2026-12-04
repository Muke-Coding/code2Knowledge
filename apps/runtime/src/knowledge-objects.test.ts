/** 结构化知识执行回归；隔离原文、真实MCP和共享内核验证证据、对象、派生映射及同输入恢复，不调用外部模型。 */
import type { GeneratedAsset } from './agent-execution.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, cp, readdir } from 'node:fs/promises';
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
