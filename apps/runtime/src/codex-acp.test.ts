/** Codex ACP入口隔离测试；用合成npm布局证明不执行CMD，也不采用适配器携带的其他CLI。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { codexAcpIdentity } from './codex-acp-identity.js';
import { codexAcpExecutable } from './codex-acp.js';

await test('Windows标准Codex npm包装解析对应原生程序，缺失程序直接拒绝', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-codex-acp-'));
  try {
    const pkg = join(root, 'node_modules/@openai/codex');
    const platform = join(root, 'node_modules/@openai/codex-win32-x64');
    mkdirSync(join(pkg, 'bin'), { recursive: true });
    mkdirSync(join(platform, 'vendor/x86_64-pc-windows-msvc/bin'), { recursive: true });
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@openai/codex' }));
    writeFileSync(
      join(platform, 'package.json'),
      JSON.stringify({ name: '@openai/codex-win32-x64' }),
    );
    writeFileSync(join(pkg, 'bin/codex.js'), '// 合成入口，不执行');
    const shim = join(root, 'codex.cmd');
    writeFileSync(shim, '"%dp0%/node_modules\\@openai\\codex\\bin\\codex.js" %*');
    assert.throws(() => codexAcpExecutable(shim, 'win32', 'x64'), /CLI_UNAVAILABLE/);
    const binary = join(platform, 'vendor/x86_64-pc-windows-msvc/bin/codex.exe');
    writeFileSync(binary, 'synthetic-native-binary');
    assert.equal(codexAcpExecutable(shim, 'win32', 'x64'), realpathSync(binary));
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'untrusted-wrapper' }));
    // 使用不同入口避免require缓存影响包身份拒绝断言。
    const secondPkg = join(root, 'node_modules/other');
    mkdirSync(join(secondPkg, 'bin'), { recursive: true });
    writeFileSync(join(secondPkg, 'package.json'), JSON.stringify({ name: 'other' }));
    writeFileSync(join(secondPkg, 'bin/run.js'), '// 合成入口，不执行');
    writeFileSync(shim, '"%dp0%/node_modules\\other\\bin\\run.js" %*');
    assert.throws(() => codexAcpExecutable(shim, 'win32', 'x64'), /CLI_UNAVAILABLE/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('POSIX原生入口保持设备明确选择的路径', () => {
  assert.equal(codexAcpExecutable('/opt/codex', 'linux', 'arm64'), '/opt/codex');
});

await test('Codex ACP身份只保留必要API密钥或有余量的访问令牌，不复制刷新凭证', () => {
  assert.deepEqual(
    JSON.parse(
      codexAcpIdentity(
        JSON.stringify({ OPENAI_API_KEY: 'synthetic-api-key', other: 'unrelated-secret' }),
      ),
    ),
    { OPENAI_API_KEY: 'synthetic-api-key' },
  );
  assert.throws(() => codexAcpIdentity('{}'));
  const now = Date.now();
  const access =
    'header.' +
    Buffer.from(JSON.stringify({ exp: Math.floor(now / 1000) + 3600 })).toString('base64url') +
    '.signature';
  const output = codexAcpIdentity(
    JSON.stringify({
      tokens: {
        access_token: access,
        id_token: 'synthetic-id',
        refresh_token: 'do-not-copy',
        account_id: 'synthetic-account',
        unrelated: 'other-secret',
      },
    }),
    now,
  );
  assert.ok(!output.includes('do-not-copy'));
  assert.ok(!output.includes('other-secret'));
  assert.equal(JSON.parse(output).tokens.refresh_token, '');
  assert.throws(() =>
    codexAcpIdentity(
      JSON.stringify({ tokens: { access_token: access, id_token: 'synthetic-id' } }),
      now + 3600000,
    ),
  );
});
