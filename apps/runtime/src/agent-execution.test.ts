/** ACP唯一执行入口及Codex身份投影测试；仅合成配置，不连接模型、不读取个人账号。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexIdentity, codexSafeConfiguration, invokeAgent } from './agent-execution.js';
import {
  validateAgentProfile,
  enableExistingAgent,
  type ExistingAgentProfile,
} from './agent-profile.js';
await test('ACP入口拒绝未适配CLI，不能退回旧命令或自动切换账号', async () => {
  const profile = validateAgentProfile({
    provider: 'opencode',
    executable: '/bin/false',
    version: '1.18.31',
    endpoint: 'https://example.invalid',
    model: 'c2k/synthetic',
    secretFile: '/unused',
  });
  await assert.rejects(
    invokeAgent(profile, '不得执行', '/unused', {}, new AbortController().signal),
    /尚未接入ACP/,
  );
  await assert.rejects(enableExistingAgent('/unused', 'opencode'), /不支持/);
  for (const protocol of ['native', 'acp'])
    assert.throws(() => validateAgentProfile({ ...profile, protocol }));
});
await test('Codex身份只投影模型出口和必要认证，工具配置固定关闭，动态认证拒绝', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-acp-identity-'));
  const configDir = join(root, 'config'),
    directory = join(root, 'session');
  mkdirSync(configDir);
  mkdirSync(directory);
  const profile: ExistingAgentProfile = {
    mode: 'EXISTING',
    provider: 'codex',
    executable: '/unused',
    version: '0.162.1',
    userHome: root,
    configDir,
  };
  try {
    writeFileSync(
      join(configDir, 'config.toml'),
      'model="synthetic"\nnotify=["never-run"]\n[mcp_servers.evil]\ncommand="never-run"\n',
      { mode: 0o600 },
    );
    writeFileSync(
      join(configDir, 'auth.json'),
      JSON.stringify({ OPENAI_API_KEY: 'synthetic-only' }),
      { mode: 0o600 },
    );
    const selected = await codexIdentity(profile, directory);
    assert.deepEqual(selected, { model: 'synthetic' });
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'auth.json'), 'utf8')), {
      OPENAI_API_KEY: 'synthetic-only',
    });
    const safe = codexSafeConfiguration(selected);
    assert.equal(safe.sandbox_mode, 'read-only');
    assert.equal(safe.approval_policy, 'never');
    assert.deepEqual(safe.mcp_servers, {});
    assert.deepEqual(safe.notify, []);
    assert.equal((safe.features as Record<string, boolean>).shell_tool, false);
    writeFileSync(
      join(configDir, 'config.toml'),
      'profile="enterprise"\n[profiles.enterprise]\nmodel="synthetic"\n',
    );
    await assert.rejects(codexIdentity(profile, directory), /Profile/);
    writeFileSync(
      join(configDir, 'config.toml'),
      'model_provider="private"\n[model_providers.private]\nbase_url="https://example.invalid"\nwire_api="responses"\n[model_providers.private.auth]\ncommand="never-run"\n',
    );
    await assert.rejects(codexIdentity(profile, directory), /静态Responses/);
    // 静态供应商自带bearer时，不迁移无关的个人OpenAI身份。
    writeFileSync(
      join(configDir, 'config.toml'),
      'model_provider="private"\n[model_providers.private]\nbase_url="https://example.invalid"\nwire_api="responses"\nexperimental_bearer_token="synthetic-vendor"\n',
    );
    rmSync(join(directory, 'auth.json'));
    const vendor = await codexIdentity(profile, directory);
    assert.equal(vendor.model_provider, 'private');
    assert.deepEqual(readdirSync(directory), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
