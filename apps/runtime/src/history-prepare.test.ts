/** 历史知识迁移验收；验证只降级审核、原件留存、真实契约错误阻断以及目录隔离，不调用模型或Git。 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareHistory } from './history-prepare.js';
import { readSkillBundle } from './skill-adapter.js';
/** 固定合成知识根，不表示真实业务核验。 */
const fixture = fileURLToPath(
  new URL('../../../verification/fixtures/skill-2.0/', import.meta.url),
);
/** @param run 隔离目录内的测试场景 @returns 测试后清理产物和原件 @throws {Error} 场景断言失败 */
async function isolated(run: (base: string) => Promise<void>): Promise<void> {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'c2k-history-'));
  try {
    await cp(fixture, join(base, 'input/domain'), { recursive: true });
    await run(base);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}
await test('历史确认状态显式降级为pending，保留原始ZIP和摘要，原目录不修改且重复输出拒绝', async () => {
  await isolated(async (base) => {
    const file = join(base, 'input/domain/domains/overview.md');
    const original = (await readFile(file, 'utf8')).replace(
      'review_status: pending',
      'review_status: confirmed',
    );
    await writeFile(file, original);
    const result = await prepareHistory(join(base, 'input'), join(base, 'output'));
    assert.equal(result.length, 1);
    assert.equal(result[0]!.importable, true);
    assert.equal(result[0]!.resetReviews, 1);
    assert.notEqual(result[0]!.originalSha256, result[0]!.migratedSha256);
    assert.equal(await readFile(file, 'utf8'), original);
    await assert.rejects(readSkillBundle(join(base, 'output/001/original.zip')));
    const next = await readSkillBundle(join(base, 'output/001/import.zip'));
    assert.match(
      next.files.find((asset) => asset.path === 'domains/overview.md')!.content,
      /review_status: pending/,
    );
    await assert.rejects(prepareHistory(join(base, 'input'), join(base, 'output')));
  });
});
await test('稳定引用错误不能自动修复，失败域不阻断其他域且不生成可导入包', async () => {
  await isolated(async (base) => {
    await cp(fixture, join(base, 'input/valid'), { recursive: true });
    const file = join(base, 'input/domain/domains/overview.md');
    await writeFile(
      file,
      (await readFile(file, 'utf8')).replaceAll('CAP:refund:refund', 'CAP:refund:missing'),
    );
    const result = await prepareHistory(join(base, 'input'), join(base, 'output'));
    assert.deepEqual(
      result.map((entry) => entry.importable),
      [false, true],
    );
    assert.equal(result[0]!.failure, 'CONTRACT_INVALID');
    assert.ok(result[0]!.diagnostics.length > 0);
    await assert.rejects(readFile(join(base, 'output/001/import.zip')));
    assert.ok(
      (await readFile(join(base, 'output/report.json'), 'utf8')).includes(
        'RESET_HISTORICAL_REVIEWS_TO_PENDING',
      ),
    );
  });
});
await test('仓库内部输出、目录链接和相对路径拒绝，不读取链接外的资产', async () => {
  await isolated(async (base) => {
    await assert.rejects(prepareHistory(join(base, 'input'), join(base, 'input/output')));
    await assert.rejects(prepareHistory('relative', join(base, 'output')));
    await symlink(join(base, 'input'), join(base, 'linked'), 'dir');
    await assert.rejects(prepareHistory(join(base, 'linked'), join(base, 'output')));
  });
});
await test('超过旧512KiB的合法业务文档通过当前完整包校验', async () => {
  await isolated(async (base) => {
    const file = join(base, 'input/domain/domains/overview.md');
    await writeFile(file, (await readFile(file, 'utf8')) + '\n' + '业务核验记录。'.repeat(40000));
    const result = await prepareHistory(join(base, 'input'), join(base, 'output'));
    assert.equal(result[0]!.importable, true);
    const bundle = await readSkillBundle(join(base, 'output/001/import.zip'));
    assert.ok(
      Buffer.byteLength(
        bundle.files.find((asset) => asset.path === 'domains/overview.md')!.content,
      ) > 524288,
    );
  });
});
