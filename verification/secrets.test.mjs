/** 发布文件扫描的隔离验收；只生成合成令牌，验证命中阻断、忽略边界、隐藏文件和脱敏输出，不读取用户账号。 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { scanRepository } from '../scripts/scan-secrets.mjs';

/**
 * 创建并清理独立Git工作区，回调内全部文件均为合成样例。
 * @param {function(string): void} execute 在临时仓库中的断言，不调用真实账号。
 * @returns {void} 断言完成且所有临时文件已回收。
 */
function fixture(execute) {
  const root = mkdtempSync(join(tmpdir(), 'c2k-secret-gate-'));
  try {
    execFileSync('git', ['init', '-q', root], { stdio: 'ignore' });
    execute(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

await test('待提交的隐藏文件令牌被发现，结果只包含位置和规则，不含正文', () => {
  fixture((root) => {
    const token = 'ghp_' + 'x'.repeat(36);
    writeFileSync(join(root, '.fixture'), token);
    const result = scanRepository(root);
    assert.equal(result.files, 1);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].file, '.fixture');
    assert.equal(result.findings[0].line, 1);
    assert.equal(JSON.stringify(result).includes(token), false);
    assert.deepEqual(Object.keys(result.findings[0]).sort(), ['file', 'line', 'rule']);
  });
});

await test('被忽略的本机状态和链接目标不读，误跟踪的忽略文件仍会检查', () => {
  fixture((root) => {
    writeFileSync(join(root, '.gitignore'), '.local/\n');
    mkdirSync(join(root, '.local'));
    writeFileSync(join(root, '.local', 'account'), 'ghp_' + 'x'.repeat(36));
    if (process.platform !== 'win32')
      symlinkSync(join(root, '.local', 'account'), join(root, 'linked'));
    const before = scanRepository(root);
    assert.equal(before.files, 1);
    assert.deepEqual(before.findings, []);
    execFileSync('git', ['add', '--force', '.local/account'], { cwd: root, stdio: 'ignore' });
    const after = scanRepository(root);
    assert.equal(after.files, 2);
    assert.equal(after.findings.length, 1);
    assert.equal(after.findings[0].file, '.local/account');
  });
});

await test('不是Git工作区时明确失败，不把未扫描当成通过', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-secret-invalid-'));
  try {
    assert.throws(() => scanRepository(root), /凭证扫描未完成/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test(
  '已跟踪目录被替换为外部符号链接时阻断，拒绝扫描链接目标',
  { skip: process.platform === 'win32' },
  () => {
    fixture((root) => {
      const outside = mkdtempSync(join(tmpdir(), 'c2k-secret-outside-'));
      try {
        mkdirSync(join(root, 'tracked'));
        writeFileSync(join(root, 'tracked', 'account'), '合成安全内容');
        execFileSync('git', ['add', 'tracked/account'], { cwd: root, stdio: 'ignore' });
        rmSync(join(root, 'tracked'), { recursive: true });
        writeFileSync(join(outside, 'account'), 'ghp_' + 'x'.repeat(36));
        symlinkSync(outside, join(root, 'tracked'));
        assert.throws(() => scanRepository(root), /凭证扫描未完成/);
      } finally {
        rmSync(outside, { recursive: true, force: true });
      }
    });
  },
);
