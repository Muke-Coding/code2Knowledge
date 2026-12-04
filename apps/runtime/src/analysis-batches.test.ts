/** 分批逆向协议的隔离验收；合成CLI不连接模型，验证全部批次被阅读、汇总失败拒绝及取消。 */
import { claudeSdkFixture } from './claude-sdk-fixture.test.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync as originalWriteFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { summarizeBatches } from './analysis-batches.js';
import type { AnalysisLease } from '@c2k/contracts';
import type { AgentProfile } from './agent-profile.js';
/** @param file 合成测试文件路径 @param data 建数正文或CLI源码 @param options 本人权限等写入选项 @returns 仅包装合成可执行脚本，普通建数原样写入 */
function writeFileSync(
  file: Parameters<typeof originalWriteFileSync>[0],
  data: Parameters<typeof originalWriteFileSync>[1],
  options?: Parameters<typeof originalWriteFileSync>[2],
): void {
  originalWriteFileSync(file, typeof data === 'string' ? claudeSdkFixture(data) : data, options);
}
/** @param run 独立合成场景 @returns 清除本轮目录，不调用本机已有账号或模型 */
async function fixture(
  run: (root: string, profile: AgentProfile, lease: AnalysisLease) => Promise<void>,
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'c2k-batches-'));
  try {
    const executable = join(root, 'claude');
    const secret = join(root, 'key');
    writeFileSync(secret, 'synthetic', { mode: 0o600 });
    writeFileSync(
      executable,
      `#!${process.execPath}\nlet p='';process.stdin.on('data',c=>p+=c);process.stdin.on('end',()=>{require('node:fs').appendFileSync(${JSON.stringify(join(root, 'calls'))},JSON.stringify(p)+'\\n');if(p.includes('INVALID_RESULT')){console.log(JSON.stringify({subtype:'success',structured_output:{files:[{path:'wrong.md',content:'invalid'}]}}));return;}if(p.includes('WAIT_CANCEL')){setTimeout(()=>{},60000);return;}const files=[{path:'batch-notes.md',content:'合成阅读笔记 code/core/service.ts:1-2; UNVERIFIED'}];const offset=p.lastIndexOf('\\nC2K_SEGMENTS:');if(offset>=0){const segments=JSON.parse(p.slice(offset+14).split('\\nC2K_VALIDATION_REPAIR')[0]);files.push({path:'coverage.json',content:JSON.stringify(segments.map(s=>({id:p.includes('WRONG_COVERAGE')?'wrong':s.id,status:'UNVERIFIED',reason:'合成结果不验证语义'})))});}console.log(JSON.stringify({subtype:'success',structured_output:{files}}));});`,
      { mode: 0o700 },
    );
    const profile: AgentProfile = {
      executable,
      version: '2.1.270',
      endpoint: 'http://127.0.0.1:1',
      model: 'synthetic',
      secretFile: secret,
    };
    await run(root, profile, {
      product: 'fixture',
      domain: 'refund',
      scope: '合成业务范围',
    } as AnalysisLease);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
await test('所有原料批均被阅读并保留汇总边界说明，不只读取首批', async () => {
  await fixture(async (root, profile, lease) => {
    const result = await summarizeBatches(
      profile,
      lease,
      ['FIRST_BATCH', 'SECOND_BATCH', 'THIRD_BATCH'],
      root,
      new AbortController().signal,
    );
    const calls = readFileSync(join(root, 'calls'), 'utf8')
      .trim()
      .split('\n')
      .map((value) => JSON.parse(value) as string);
    assert.equal(calls.length, 3);
    for (const marker of ['FIRST_BATCH', 'SECOND_BATCH', 'THIRD_BATCH'])
      assert.equal(calls.filter((value) => value.includes(marker)).length, 1);
    assert.match(result, /3 批/);
    assert.match(result, /有损模型摘要/);
  });
});
await test('任一批持续返回非协议文件在有界修复后失败，取消不会继续读取后续批次', async () => {
  await fixture(async (root, profile, lease) => {
    await assert.rejects(
      summarizeBatches(
        profile,
        lease,
        ['INVALID_RESULT', 'NEVER_READ'],
        root,
        new AbortController().signal,
      ),
      /ASSET_VALIDATION_FAILED/,
    );
    assert.equal(readFileSync(join(root, 'calls'), 'utf8').includes('NEVER_READ'), false);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      summarizeBatches(profile, lease, ['WAIT_CANCEL'], root, controller.signal),
    );
  });
});

await test('逐片段处置清单须与设备输入完全一致，错误摘要不得冒充完整覆盖', async () => {
  await fixture(async (root, profile, lease) => {
    const batch =
      'metadata\nC2K_SEGMENTS:' +
      JSON.stringify([
        {
          id: 'a'.repeat(64),
          path: 'code/core/service.ts',
          startLine: 1,
          endLine: 2,
          content: 'synthetic',
        },
      ]);
    const result = await summarizeBatches(
      profile,
      lease,
      [batch],
      root,
      new AbortController().signal,
    );
    assert.match(result, /片段处置记录：1项/);
    assert.deepEqual(JSON.parse(readFileSync(join(root, 'batch-coverage.json'), 'utf8')), [
      { id: 'a'.repeat(64), status: 'UNVERIFIED' },
    ]);
    await assert.rejects(
      summarizeBatches(
        profile,
        lease,
        ['WRONG_COVERAGE' + batch],
        root,
        new AbortController().signal,
      ),
      /ASSET_VALIDATION_FAILED/,
    );
  });
});
