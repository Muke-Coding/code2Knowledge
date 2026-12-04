/** 受控Agent适配测试；使用明确标记的合成CLI进程，不调用真实模型；验证参数、最小环境、纯Skill产物与取消。 */
import { claudeSdkFixture } from './claude-sdk-fixture.test.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync as originalWriteFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { disableAgent } from './agent-profile.js';
import { analyzeWithClaude } from './claude-agent.js';
import { readSkillBytes } from './skill-adapter.js';
import type { AnalysisLease } from '@c2k/contracts';
/** @param file 合成测试文件路径 @param data 建数正文或CLI源码 @param options 本人权限等写入选项 @returns 仅包装合成可执行脚本，普通建数原样写入 */
function writeFileSync(
  file: Parameters<typeof originalWriteFileSync>[0],
  data: Parameters<typeof originalWriteFileSync>[1],
  options?: Parameters<typeof originalWriteFileSync>[2],
): void {
  originalWriteFileSync(file, typeof data === 'string' ? claudeSdkFixture(data) : data, options);
}
/** @param execute 合成场景 @returns 每次独立模型配置和任务目录，失败仍清理；不借用个人Claude设置 */
async function fixture(
  execute: (root: string, home: string, lease: AnalysisLease) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'c2k-claude-fixture-'));
  const home = join(root, 'device');
  mkdirSync(home, { mode: 0o700 });
  const executable = join(root, 'claude-fixture');
  const secret = join(root, 'model.key');
  writeFileSync(secret, 'synthetic-model-test-key', { mode: 0o600 });
  // 合成CLI只识别固定调用协议；检查最小环境并模拟结构化模板填充，不代表真实业务逆向。
  writeFileSync(
    executable,
    `#!${process.execPath}\nif(process.argv.includes('--version')){console.log('2.1.270 (Claude Code)');process.exit(0)}\nif(process.env.C2K_RUNTIME_HOME||process.env.ANTHROPIC_AUTH_TOKEN||process.env.HTTP_PROXY||process.env.ANTHROPIC_BASE_URL!=='http://127.0.0.1:1')process.exit(2);\nlet prompt='';process.stdin.on('data',x=>prompt+=x);process.stdin.on('end',()=>{if(prompt.includes('WAIT_FOR_CANCEL')){setTimeout(()=>{},60000);return}const start=prompt.indexOf('{"product":');const end=prompt.indexOf('\\nSkill固定规范：');const input=JSON.parse(prompt.slice(start,end));const files=input.templates.map(f=>({...f,content:f.content.replaceAll('需补充','合成分析内容，仅用于适配测试').replaceAll('尚未分析','未做业务真实性验收').replace(/(preconditions|steps|data_changes|async_events|failures|compensation): \\[\\]/g,'$1: [未在合成场景中验证]')}));console.log(JSON.stringify({subtype:'success',is_error:false,structured_output:{files}}));});\n`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(home, 'agent.json'),
    JSON.stringify({
      executable,
      version: '2.1.270',
      endpoint: 'http://127.0.0.1:1',
      model: 'synthetic-only',
      secretFile: secret,
    }),
    { mode: 0o600 },
  );
  const lease: AnalysisLease = {
    available: true,
    agentId: 'claude',
    taskId: '11111111-1111-1111-1111-111111111111',
    attemptId: '22222222-2222-2222-2222-222222222222',
    leaseId: '33333333-3333-3333-3333-333333333333',
    fence: 1,
    sourceId: '44444444-4444-4444-4444-444444444444',
    sourceRevision: 0,
    branch: 'main',
    product: 'fixture',
    domain: 'refund',
    scope: '合成分析范围',
    documentsChoice: 'NONE',
    sources: [
      {
        sourceId: '44444444-4444-4444-4444-444444444444',
        revision: 0,
        alias: 'fixture-core',
        kind: 'REPOSITORY',
        branch: 'main',
        locator: '',
        directorySelectionId: '',
        paths: [],
      },
    ],
  };
  try {
    await execute(root, home, lease);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await test('合成CLI只获专用模型key与固定无工具参数，五类产物通过真实Skill内核且保留pending', async () => {
  await fixture(async (root, home, lease) => {
    const directory = join(root, 'job');
    mkdirSync(directory, { mode: 0o700 });
    mkdirSync(join(directory, 'materials'), { mode: 0o700 });
    const result = await analyzeWithClaude(
      home,
      lease,
      {
        sources: [
          {
            kind: 'code',
            repository: 'fixture-core',
            commit: 'a'.repeat(40),
            documentId: '',
            path: '',
            sourceId: lease.sourceId,
            revision: 0,
          },
        ],
        context: '合成源码，不代表客户知识',
        fileCount: 1,
      },
      directory,
      new AbortController().signal,
    );
    const bundle = await readSkillBytes(result.archive);
    assert.equal(bundle.files.length, 17);
    assert.equal(result.agentVersion, '2.1.270');
    assert.equal(
      bundle.files.some((file) => file.content.includes('synthetic-model-test-key')),
      false,
    );
    assert.match(
      bundle.files.find((file) => file.path === 'domains/overview.md')!.content,
      /review_status: pending/,
    );
  });
});
await test('取消中止模型子进程，显式停用时不调用已有Claude登录', async () => {
  await fixture(async (root, home, lease) => {
    const directory = join(root, 'job');
    mkdirSync(directory, { mode: 0o700 });
    mkdirSync(join(directory, 'materials'), { mode: 0o700 });
    lease.scope = 'WAIT_FOR_CANCEL';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 200);
    try {
      await assert.rejects(
        analyzeWithClaude(
          home,
          lease,
          { sources: [], context: '', fileCount: 0 },
          directory,
          controller.signal,
        ),
      );
    } finally {
      clearTimeout(timer);
    }
  });
  await fixture(async (root, _home, lease) => {
    const empty = join(root, 'empty');
    mkdirSync(empty, { mode: 0o700 });
    disableAgent(empty);
    await assert.rejects(
      analyzeWithClaude(
        empty,
        lease,
        { sources: [], context: '', fileCount: 0 },
        empty,
        new AbortController().signal,
      ),
    );
  });
});

await test('大量资料重复来源清单超预算时在模型调用前拒绝，不截断来源', async () => {
  await fixture(async (root, home, lease) => {
    const directory = join(root, 'job');
    mkdirSync(directory, { mode: 0o700 });
    mkdirSync(join(directory, 'materials'), { mode: 0o700 });
    const sources: import('./analysis-materials.js').MaterialSource[] = [
      {
        kind: 'code',
        repository: 'core',
        commit: 'a'.repeat(40),
        documentId: '',
        path: '',
        sourceId: lease.sourceId,
        revision: 0,
      },
    ];
    for (let index = 0; index < 127; index++)
      sources.push({
        kind: 'document',
        repository: '',
        commit: 'b'.repeat(64),
        documentId: 'design-' + index,
        path: 'spec/' + 'a'.repeat(400) + index + '.md',
        sourceId: lease.sourceId,
        revision: 0,
      });
    // 替身仅允许版本探测，任何模型调用都会留下标记；异常须来自模型前清单预算。
    const marker = join(root, 'model-was-called');
    writeFileSync(
      join(root, 'claude-fixture'),
      `#!${process.execPath}\nif(process.argv.includes('--version'))console.log('2.1.270 (Claude Code)');else{require('node:fs').writeFileSync(${JSON.stringify(marker)},'called');process.exit(2)}\n`,
      { mode: 0o700 },
    );
    await assert.rejects(
      analyzeWithClaude(
        home,
        lease,
        { sources, context: '', fileCount: 128 },
        directory,
        new AbortController().signal,
      ),
      /MATERIALS_LIMIT/,
    );
    const { existsSync } = await import('node:fs');
    assert.equal(existsSync(marker), false);
  });
});

await test('无需启用直接复用已有身份和模型设置，仍禁用工具、MCP和设置自动发现，不继承设备或任意环境', async () => {
  await fixture(async (root, home, lease) => {
    const configDir = join(root, 'existing-config');
    mkdirSync(configDir, { mode: 0o700 });
    writeFileSync(
      join(configDir, 'settings.json'),
      JSON.stringify({
        env: {
          ANTHROPIC_API_KEY: 'synthetic-existing-key',
          ANTHROPIC_BASE_URL: 'http://127.0.0.1:1',
          NODE_OPTIONS: 'not-inherited',
        },
        hooks: { Stop: ['never-run'] },
      }),
      { mode: 0o600 },
    );
    const executable = join(root, 'claude-fixture');
    const { readFileSync } = await import('node:fs');
    const script = readFileSync(executable, 'utf8').replace(
      "process.env.ANTHROPIC_BASE_URL!=='http://127.0.0.1:1'",
      "process.env.ANTHROPIC_BASE_URL!=='http://127.0.0.1:1'||process.env.CLAUDE_CONFIG_DIR===" +
        JSON.stringify(configDir) +
        "||process.env.NODE_OPTIONS||process.env.ANTHROPIC_API_KEY!=='synthetic-existing-key'",
    );
    // 合成命令放在隔离PATH首位；删除显式配置，验证默认路径不会调用用户真实CLI。
    writeFileSync(
      join(root, 'claude'),
      script.replace('process.env.HOME!==' + JSON.stringify(root) + '||', ''),
      { mode: 0o700 },
    );
    rmSync(join(home, 'agent.json'));
    const previousPath = process.env.PATH,
      previousConfig = process.env.CLAUDE_CONFIG_DIR;
    process.env.PATH = root + ':' + (previousPath ?? '/usr/bin:/bin');
    process.env.CLAUDE_CONFIG_DIR = configDir;
    try {
      const directory = join(root, 'job');
      mkdirSync(directory, { mode: 0o700 });
      mkdirSync(join(directory, 'materials'), { mode: 0o700 });
      const result = await analyzeWithClaude(
        home,
        lease,
        {
          sources: [
            {
              kind: 'code',
              repository: 'fixture-core',
              commit: 'a'.repeat(40),
              documentId: '',
              path: '',
              sourceId: lease.sourceId,
              revision: 0,
            },
          ],
          context: '合成已有账号场景',
          fileCount: 1,
        },
        directory,
        new AbortController().signal,
      );
      assert.equal(result.agentVersion, '2.1.270');
      assert.ok(result.archive.length > 0);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      if (previousConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = previousConfig;
    }
  });
});

await test('工具执行只生成一个候选，不将旧批次计数伪称为阅读覆盖', async () => {
  await fixture(async (root, home, lease) => {
    const { readFileSync } = await import('node:fs');
    const executable = join(root, 'claude-fixture');
    const script = readFileSync(executable, 'utf8').replace(
      'const start=prompt.indexOf',
      "if(prompt.startsWith('C2K_BATCH_READING')){const offset=prompt.lastIndexOf('\\nC2K_SEGMENTS:');const segments=JSON.parse(prompt.slice(offset+14));console.log(JSON.stringify({subtype:'success',is_error:false,structured_output:{files:[{path:'batch-notes.md',content:'合成跨批业务笔记；未核实语义'},{path:'coverage.json',content:JSON.stringify(segments.map(s=>({id:s.id,status:'UNVERIFIED',reason:'合成测试未验证业务'})))}]}}));return;}const start=prompt.indexOf",
    );
    writeFileSync(executable, script, { mode: 0o700 });
    const directory = join(root, 'batch-job');
    mkdirSync(directory, { mode: 0o700 });
    mkdirSync(join(directory, 'materials'), { mode: 0o700 });
    const batches = ['a', 'b'].map(
      (id) =>
        'metadata\nC2K_SEGMENTS:' +
        JSON.stringify([
          {
            id: id.repeat(64),
            path: 'code/fixture-core/' + id + '.ts',
            startLine: 1,
            endLine: 1,
            content: '合成源码',
          },
        ]),
    );
    const result = await analyzeWithClaude(
      home,
      lease,
      {
        sources: [
          {
            kind: 'code',
            repository: 'fixture-core',
            commit: 'a'.repeat(40),
            documentId: '',
            path: '',
            sourceId: lease.sourceId,
            revision: 0,
          },
        ],
        context: '可信设备覆盖摘要',
        batches,
        fileCount: 2,
        coverage: { scannedFiles: 3, includedFiles: 2, excluded: { sensitive: 1 }, batchCount: 2 },
      },
      directory,
      new AbortController().signal,
    );
    const bundle = await readSkillBytes(result.archive);
    const overview = bundle.files.find((file) => file.path === 'domains/overview.md')!.content;
    assert.match(overview, /设备执行覆盖记录/);
    assert.match(overview, /agent-tools/);
    assert.match(overview, /"sensitive":1/);
    assert.equal(bundle.files.length, 17);
  });
});

await test('真实内核拒绝编造审核后向同一合成模型反馈具体错误，修复仍须通过原契约', async () => {
  await fixture(async (root, home, lease) => {
    const { readFileSync } = await import('node:fs');
    const executable = join(root, 'claude-fixture');
    const script = readFileSync(executable, 'utf8').replace(
      "console.log(JSON.stringify({subtype:'success',is_error:false,structured_output:{files}}));",
      "if(!prompt.includes('C2K_VALIDATION_REPAIR')){const target=files.find(f=>f.path==='domains/capabilities.yaml');target.content=target.content.replace('pending','confirmed');}else if(!prompt.includes('人工审核缺少真实依据')||!prompt.includes('write_object按稳定ID修复')||prompt.includes('不得伪造证据、降低校验或执行工具'))process.exit(9);console.log(JSON.stringify({subtype:'success',is_error:false,structured_output:{files}}));",
    );
    writeFileSync(executable, script, { mode: 0o700 });
    const directory = join(root, 'repair-job');
    mkdirSync(directory, { mode: 0o700 });
    mkdirSync(join(directory, 'materials'), { mode: 0o700 });
    const result = await analyzeWithClaude(
      home,
      lease,
      {
        sources: [
          {
            kind: 'code',
            repository: 'fixture-core',
            commit: 'a'.repeat(40),
            documentId: '',
            path: '',
            sourceId: lease.sourceId,
            revision: 0,
          },
        ],
        context: '合成内容',
        fileCount: 1,
      },
      directory,
      new AbortController().signal,
    );
    const bundle = await readSkillBytes(result.archive);
    assert.ok(bundle.files.every((file) => !file.content.includes('review_status: confirmed')));
    assert.deepEqual(
      JSON.parse(readFileSync(join(directory, 'analysis-validation.json'), 'utf8')),
      [
        {
          stage: 'FINAL',
          attempt: 1,
          issue: 'CONTRACT',
          locations: [
            {
              file: 'domains/capabilities.yaml',
              constraint: '业务资产格式或字段约束不符',
              count: 1,
            },
          ],
        },
      ],
    );
  });
});
