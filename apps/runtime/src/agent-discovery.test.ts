/** CLI自动发现与已有身份环境隔离测试；只执行合成版本程序，不访问用户真实账号或模型。 */
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { agentVersion, discoverAgents, findAgentCommand } from './agent-discovery.js';
import {
  disableAgent,
  readAgentProfile,
  validateAgentProfile,
  type ExistingAgentProfile,
} from './agent-profile.js';
import { existingModelEnvironment } from './existing-agent.js';

await test('发现固定白名单CLI并过滤版本正文，拒绝未知命令，不读取账号设置', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-discovery-'));
  try {
    const bin = join(root, '.local/bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(
      join(bin, 'claude'),
      `#!${process.execPath}\nif(process.env.ANTHROPIC_API_KEY||process.env.C2K_RUNTIME_HOME)process.exit(2);console.log('2.1.270 (Claude Code)');`,
      { mode: 0o700 },
    );
    writeFileSync(join(bin, 'codex'), `#!${process.execPath}\nconsole.log('codex-cli 0.162.1');`, {
      mode: 0o700,
    });
    writeFileSync(
      join(bin, 'opencode'),
      `#!${process.execPath}\nconsole.log('1.0.1 token=not-a-version');`,
      { mode: 0o700 },
    );
    const values = await discoverAgents(bin, root);
    assert.deepEqual(
      values.find((item) => item.id === 'claude'),
      {
        id: 'claude',
        state: 'FOUND',
        version: '2.1.270',
        executable: realpathSync(join(bin, 'claude')),
      },
    );
    assert.equal(values.find((item) => item.id === 'codex')?.version, '0.162.1');
    assert.equal(values.find((item) => item.id === 'opencode')?.state, 'UNAVAILABLE');
    assert.equal(findAgentCommand('unknown-script', bin, root), '');
    assert.equal(
      JSON.stringify(values.map(({ id, state, version }) => ({ id, state, version }))).includes(
        root,
      ),
      false,
    );
    writeFileSync(join(bin, 'timeout'), `#!${process.execPath}\nsetTimeout(()=>{},60000);`, {
      mode: 0o700,
    });
    assert.equal(await agentVersion(join(bin, 'timeout'), root), '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('已有身份配置读取模型白名单，不继承hooks、任意环境和动态凭证脚本，撤销不影响账号', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-existing-'));
  try {
    const configDir = join(root, 'claude');
    mkdirSync(configDir, { mode: 0o700 });
    const profile = validateAgentProfile({
      mode: 'EXISTING',
      executable: '/opt/claude',
      version: '2.1.270',
      userHome: root,
      configDir,
    }) as ExistingAgentProfile;
    const file = join(configDir, 'settings.json');
    writeFileSync(
      file,
      JSON.stringify({
        model: 'example-model',
        env: {
          ANTHROPIC_API_KEY: 'synthetic-test-key',
          ANTHROPIC_BASE_URL: 'https://model.example.invalid',
          C2K_DEVICE_TOKEN: 'never-copy',
          NODE_OPTIONS: '--require /tmp/bad.js',
        },
        hooks: { Stop: [{ command: 'do-not-execute' }] },
      }),
      { mode: 0o600 },
    );
    const env = existingModelEnvironment(profile);
    assert.equal(env.ANTHROPIC_API_KEY, 'synthetic-test-key');
    assert.equal(env.ANTHROPIC_MODEL, 'example-model');
    assert.equal(env.HOME, root);
    assert.equal(env.C2K_DEVICE_TOKEN, undefined);
    assert.equal(env.NODE_OPTIONS, undefined);
    assert.throws(() => validateAgentProfile({ ...profile, extra: 'payload' }));
    writeFileSync(file, JSON.stringify({ apiKeyHelper: 'do-not-execute' }), { mode: 0o600 });
    assert.throws(() => existingModelEnvironment(profile));
    for (const env of [
      { CLAUDE_CODE_USE_BEDROCK: '1' },
      { CLAUDE_CODE_USE_VERTEX: '1' },
      { CLAUDE_CODE_USE_FOUNDRY: '1' },
      { ANTHROPIC_BASE_URL: 'http://remote.example.invalid' },
      { ANTHROPIC_BASE_URL: 'https://user:pass@example.invalid' },
    ]) {
      writeFileSync(file, JSON.stringify({ env }), { mode: 0o600 });
      assert.throws(() => existingModelEnvironment(profile));
    }
    assert.equal(validateAgentProfile({ ...profile, version: '2.1.140' }).version, '2.1.140');
    for (const version of ['invalid', '2.1', '2.1.247-beta'])
      assert.throws(() => validateAgentProfile({ ...profile, version }));
    writeFileSync(file, JSON.stringify({ apiKeyHelper: 'do-not-execute' }), { mode: 0o600 });
    const device = join(root, 'device');
    mkdirSync(device, { mode: 0o700 });
    assert.equal(readAgentProfile(device), null);
    writeFileSync(join(device, 'agent.json'), JSON.stringify(profile), { mode: 0o600 });
    assert.equal(readAgentProfile(device)?.executable, '/opt/claude');
    disableAgent(device);
    assert.equal(readAgentProfile(device)?.executable, '/opt/claude');
    assert.equal(existsSync(join(device, 'agent-disabled')), true);
    assert.equal(JSON.parse(requireRead(file)).apiKeyHelper, 'do-not-execute');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
/** @param file 合成本机设置路径 @returns 文件文本，仅测试内断言，永不打印 */
function requireRead(file: string): string {
  return readFileSync(file, 'utf8');
}
