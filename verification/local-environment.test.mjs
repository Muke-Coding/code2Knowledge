/** JDK来源解析验收；只使用合成可执行文件占位，不启动Java、Docker或写入开发凭证。 */
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resolveJavaHome } from '../scripts/local-environment.mjs';

await test('专用JDK配置优先，显式无效配置拒绝，不能静默落入宿主个人目录', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-java-home-'));
  try {
    mkdirSync(join(root, 'bin'));
    writeFileSync(
      join(root, 'bin', process.platform === 'win32' ? 'java.exe' : 'java'),
      'synthetic-only',
    );
    assert.equal(resolveJavaHome({ C2K_JAVA_HOME: root, JAVA_HOME: '/invalid-fallback' }), root);
    assert.equal(resolveJavaHome({ JAVA_HOME: root }), root);
    assert.throws(() => resolveJavaHome({ C2K_JAVA_HOME: '', JAVA_HOME: root }), /JDK21/);
    assert.throws(() => resolveJavaHome({ C2K_JAVA_HOME: '/invalid', JAVA_HOME: root }), /JDK21/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
