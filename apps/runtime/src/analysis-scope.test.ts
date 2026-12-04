/** 业务范围自动选材的隔离验收；合成CLI只验证路径协议及覆盖统计，不代表模型选材质量。 */
import { claudeSdkFixture } from './claude-sdk-fixture.test.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync as originalWriteFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { planScopedBatches } from './analysis-scope.js';
import type { AgentProfile } from './agent-profile.js';
import type { AnalysisLease } from '@c2k/contracts';
/** 合成规划器记录的单个目录项，仅用于验证组内编号与可信路径映射。 */
interface CapturedScopeEntry {
  /** 当前组内一基编号。 */
  id: number;
  /** 设备原始相对路径。 */
  path: string;
}
/** @param file 合成测试文件路径 @param data 建数正文或CLI源码 @param options 本人权限等写入选项 @returns 仅包装合成可执行脚本，普通建数原样写入 */
function writeFileSync(
  file: Parameters<typeof originalWriteFileSync>[0],
  data: Parameters<typeof originalWriteFileSync>[1],
  options?: Parameters<typeof originalWriteFileSync>[2],
): void {
  originalWriteFileSync(file, typeof data === 'string' ? claudeSdkFixture(data) : data, options);
}
/** @param execute 独立协议场景 @returns 失败也清理任务根和合成凭证，不调用真实账号 */
async function fixture(
  execute: (
    root: string,
    profile: AgentProfile,
    lease: AnalysisLease,
    batches: string[],
  ) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'c2k-scope-'));
  try {
    const executable = join(root, 'claude');
    const secretFile = join(root, 'key');
    writeFileSync(secretFile, 'synthetic-only', { mode: 0o600 });
    writeFileSync(
      executable,
      `#!${process.execPath}\nlet p='';process.stdin.on('data',x=>p+=x);process.stdin.on('end',()=>{const input=JSON.parse(p.slice(p.indexOf('{"scope":')).split('\\nC2K_VALIDATION_REPAIR')[0]);const selectedIds=input.scope==='UNKNOWN_PATH'?[999999]:input.files.filter(f=>f.path.includes('/refund/')).map(f=>f.id);console.log(JSON.stringify({subtype:'success',structured_output:{files:[{path:'scope-plan.json',content:JSON.stringify({selectedIds,reason:'合成测试按退款模块匹配，不验证真实语义'})}]}}));});`,
      { mode: 0o700 },
    );
    const batches = Array.from(
      { length: 9 },
      (_, index) =>
        'metadata\nC2K_SEGMENTS:' +
        JSON.stringify([
          {
            id: String(index).repeat(64),
            path:
              index === 0
                ? 'code/core/refund/service.ts'
                : index === 1
                  ? 'code/core/README.md'
                  : index === 2
                    ? 'documents/spec/prd.md'
                    : 'code/core/catalog/file-' + index + '.ts',
            startLine: 1,
            endLine: 1,
            content: '完整原文-' + index,
          },
        ]),
    );
    await execute(
      root,
      {
        executable,
        version: '2.1.270',
        endpoint: 'http://127.0.0.1:1',
        model: 'synthetic',
        secretFile,
      },
      { scope: '退款业务', product: 'fixture', domain: 'refund' } as AnalysisLease,
      batches,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await test('大仓库按业务范围自动选材，资料和项目说明保留，排除统计明确且原文不被修改', async () => {
  await fixture(async (root, profile, lease, batches) => {
    const result = await planScopedBatches(
      profile,
      lease,
      batches,
      root,
      new AbortController().signal,
    );
    assert.equal(result.availableFiles, 9);
    assert.equal(result.selectedFiles, 3);
    assert.equal(result.excludedByScope, 6);
    assert.equal(result.batches.length, 1);
    for (const marker of ['完整原文-0', '完整原文-1', '完整原文-2'])
      assert.ok(result.batches[0]!.includes(marker));
    assert.equal(result.batches[0]!.includes('完整原文-3'), false);
  });
});
await test('规划返回未授权路径或任务取消时拒绝，不能扩大材料集合；小任务不调用规划模型', async () => {
  await fixture(async (root, profile, lease, batches) => {
    lease.scope = 'UNKNOWN_PATH';
    await assert.rejects(
      planScopedBatches(profile, lease, batches, root, new AbortController().signal),
      /ASSET_VALIDATION_FAILED/,
    );
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(planScopedBatches(profile, lease, batches, root, controller.signal));
    const result = await planScopedBatches(
      { ...profile, executable: '/not-installed' },
      lease,
      batches.slice(0, 2),
      root,
      new AbortController().signal,
    );
    assert.deepEqual(result.batches, batches.slice(0, 2));
    assert.equal(result.excludedByScope, 0);
  });
});

await test('大仓库选材返回未知编号时反馈原清单约束，下一次合法选材可继续', async () => {
  await fixture(async (root, profile, lease, batches) => {
    const { readFileSync } = await import('node:fs');
    const script = readFileSync(profile.executable, 'utf8').replace(
      "input.scope==='UNKNOWN_PATH'?",
      "input.scope==='REPAIR_PATHS'&&!p.includes('C2K_VALIDATION_REPAIR')?[999999]:input.scope==='UNKNOWN_PATH'?",
    );
    writeFileSync(profile.executable, script, { mode: 0o700 });
    lease.scope = 'REPAIR_PATHS';
    const result = await planScopedBatches(
      profile,
      lease,
      batches,
      root,
      new AbortController().signal,
    );
    assert.equal(result.selectedFiles, 3);
    assert.equal(result.excludedByScope, 6);
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'analysis-validation.json'), 'utf8')), [
      { stage: 'SCOPE', attempt: 1, issue: 'SCOPE_PATHS' },
    ]);
  });
});

await test('四千文件按实际编号目录字节分组，每组编号重置且映射回本组首文件', async () => {
  await fixture(async (root, profile, lease) => {
    const { readFileSync } = await import('node:fs');
    const captured = join(root, 'groups.jsonl');
    writeFileSync(
      profile.executable,
      `#!${process.execPath}\nconst fs=require('node:fs');let p='';process.stdin.on('data',x=>p+=x);process.stdin.on('end',()=>{const input=JSON.parse(p.slice(p.indexOf('{"scope":')).split('\\nC2K_VALIDATION_REPAIR')[0]);fs.appendFileSync(${JSON.stringify(captured)},JSON.stringify(input.files)+'\\n');console.log(JSON.stringify({subtype:'success',structured_output:{files:[{path:'scope-plan.json',content:JSON.stringify({selectedIds:[1],reason:'合成分组边界测试'})}]}}));});`,
      { mode: 0o700 },
    );
    const parts = Array.from({ length: 4000 }, (_, index) => ({
      id: String(index).padStart(64, '0'),
      path: 'code/core/item-' + index + '.ts',
      startLine: 1,
      endLine: 1,
      content: '合成原文',
    }));
    const batches = Array.from(
      { length: 9 },
      (_, index) =>
        'metadata\nC2K_SEGMENTS:' +
        JSON.stringify(parts.filter((_, partIndex) => partIndex % 9 === index)),
    );
    const result = await planScopedBatches(
      profile,
      lease,
      batches,
      root,
      new AbortController().signal,
    );
    const groups = readFileSync(captured, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as CapturedScopeEntry[]);
    assert.ok(groups.length > 1);
    assert.equal(
      groups.reduce((count, group) => count + group.length, 0),
      4000,
    );
    for (const group of groups) {
      assert.ok(Buffer.byteLength(JSON.stringify(group)) <= 131072);
      assert.equal(group[0]!.id, 1);
    }
    assert.deepEqual(
      result.selectedPaths,
      groups.map((group) => group[0]!.path),
    );
  });
});
