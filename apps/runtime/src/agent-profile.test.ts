/** 本机模型配置边界测试；不读取真实凭证、不连接模型、不修改个人Claude目录。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  writeFileSync,
  chmodSync,
  mkdirSync,
  readFileSync,
  existsSync,
  realpathSync,
  symlinkSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  configureAgent,
  disableAgent,
  discoverExecutionAgents,
  resolveAgentProfile,
  readAgentProfile,
  readLocalSecretFile,
  validateAgentProfile,
} from './agent-profile.js';
await test('专用配置仅显式保存到本机；无文件返回空配置，宽权限/链接/超限拒绝', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-agent-profile-'));
  try {
    const home = join(root, 'device');
    assert.equal(readAgentProfile(home), null);
    const file = join(root, 'config.json');
    const value = {
      executable: '/opt/claude',
      version: '2.1.270',
      endpoint: 'https://model.example.invalid/anthropic',
      model: 'enterprise-claude',
      secretFile: join(root, 'model.key'),
    };
    writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    configureAgent(home, file);
    assert.deepEqual(readAgentProfile(home), value);
    // 已发布设备可无交互升级；仅磁盘读取剥离合法旧协议，新配置仍拒绝协议选择。
    for (const protocol of ['native', 'acp']) {
      writeFileSync(join(home, 'agent.json'), JSON.stringify({ ...value, protocol }), {
        mode: 0o600,
      });
      assert.deepEqual(readAgentProfile(home), value);
      assert.throws(() => validateAgentProfile({ ...value, protocol }));
    }
    writeFileSync(join(home, 'agent.json'), JSON.stringify({ ...value, protocol: 'unknown' }));
    assert.throws(() => readAgentProfile(home));
    configureAgent(home, file);
    chmodSync(file, 0o644);
    assert.throws(() => configureAgent(home, file));
    assert.deepEqual(readAgentProfile(home), value);
    chmodSync(file, 0o600);
    const link = join(root, 'link');
    symlinkSync(file, link);
    assert.throws(() => readLocalSecretFile(link));
    writeFileSync(file, Buffer.alloc(8193));
    assert.throws(() => readLocalSecretFile(file));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
await test('拒绝内嵌凭证/明文远程/额外命令配置，不将局部模型选择当企业外发授权', () => {
  const value = {
    executable: '/opt/claude',
    version: '2.1.270',
    endpoint: 'https://model.example.invalid',
    model: 'enterprise-claude',
    secretFile: '/private/model.key',
  };
  for (const endpoint of [
    'http://model.example.invalid',
    'https://u:p@example.invalid',
    'https://example.invalid?key=value',
    'https://example.invalid#value',
    'file:///tmp/model',
  ])
    assert.throws(() => validateAgentProfile({ ...value, endpoint }));
  assert.throws(() =>
    validateAgentProfile({ ...value, executable: 'claude --dangerously-skip-permissions' }),
  );
  assert.throws(() => validateAgentProfile({ ...value, extra: 'command' }));
  assert.equal(
    (validateAgentProfile({ ...value, endpoint: 'http://127.0.0.1:1234' }) as typeof value)
      .endpoint,
    'http://127.0.0.1:1234',
  );
});

// 自动解析只执行合成CLI的版本命令，不读取真实HOME，不发模型请求。
await test('任务选择CLI后无需启用；专用配置仅匹配自身CLI，显式停用保持生效', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-default-cli-'));
  const home = join(root, 'device'),
    userHome = join(root, 'owner'),
    bin = join(root, 'bin');
  mkdirSync(userHome);
  mkdirSync(bin);
  try {
    for (const [id, version] of [
      ['claude', '2.1.270'],
      ['codex', '0.162.1'],
      ['opencode', '1.18.31'],
    ])
      writeFileSync(
        join(bin, id!),
        '#!' +
          process.execPath +
          "\nif(process.argv.length!==3||process.argv[2]!=='--version')process.exit(91);console.log('" +
          version +
          "');\n",
        { mode: 0o700 },
      );
    const context = { path: bin, userHome, environment: {} };
    assert.equal(await resolveAgentProfile(home, 'legacy', context), null);
    for (const id of ['claude', 'codex']) {
      const profile = await resolveAgentProfile(home, id, context);
      assert.equal(profile?.mode, 'EXISTING');
      assert.equal(profile?.provider, id);
      assert.equal(profile?.executable, realpathSync(join(bin, id)));
    }
    assert.equal(existsSync(join(home, 'agent.json')), false);
    const file = join(root, 'dedicated.json');
    const dedicated = {
      executable: '/opt/claude-only',
      version: '2.1.270',
      endpoint: 'https://example.invalid',
      model: 'fixture',
      secretFile: join(root, 'key'),
    };
    writeFileSync(file, JSON.stringify(dedicated), { mode: 0o600 });
    configureAgent(home, file);
    assert.deepEqual(await resolveAgentProfile(home, 'legacy', context), dedicated);
    assert.deepEqual(await resolveAgentProfile(home, 'claude', context), dedicated);
    assert.equal((await resolveAgentProfile(home, 'codex', context))?.provider, 'codex');
    disableAgent(home);
    disableAgent(home);
    assert.equal(await resolveAgentProfile(home, 'codex', context), null);
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'agent.json'), 'utf8')), dedicated);
    configureAgent(home, file);
    assert.equal((await resolveAgentProfile(home, 'codex', context))?.provider, 'codex');
    writeFileSync(join(bin, 'codex'), '#!' + process.execPath + "\nconsole.log('0.1.0');\n", {
      mode: 0o700,
    });
    assert.equal((await resolveAgentProfile(home, 'codex', context))?.version, '0.1.0');
    await assert.rejects(resolveAgentProfile(home, 'arbitrary', context));
    // 已有专用Claude优先，不受服务环境覆盖影响；其他自动CLI覆盖须在继承前拒绝。
    const empty = join(root, 'empty');
    for (const key of ['ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX'])
      await assert.rejects(
        resolveAgentProfile(empty, 'claude', { ...context, environment: { [key]: 'synthetic' } }),
      );
    await assert.rejects(
      resolveAgentProfile(home, 'opencode', {
        ...context,
        environment: { OPENCODE_CONFIG_DIR: join(root, 'overlay') },
      }),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

await test('非PATH专用CLI进入发现清单，探测HOME和cwd与设备凭证目录隔离', async () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-dedicated-inventory-'));
  const home = join(root, 'device'),
    executable = join(root, 'private-cli');
  try {
    const config = join(root, 'profile.json');
    writeFileSync(
      config,
      JSON.stringify({
        provider: 'codex',
        executable,
        version: '0.162.1',
        endpoint: 'https://example.invalid',
        model: 'fixture',
        secretFile: join(root, 'key'),
      }),
      { mode: 0o600 },
    );
    configureAgent(home, config);
    writeFileSync(
      executable,
      '#!' +
        process.execPath +
        '\nif(process.env.HOME===' +
        JSON.stringify(home) +
        '||process.cwd()===' +
        JSON.stringify(home) +
        "||require('node:fs').existsSync('device.json')||process.argv[2]!=='--version')process.exit(91);console.log('0.162.1');\n",
      { mode: 0o700 },
    );
    const agents = await discoverExecutionAgents(home);
    assert.equal(agents.find((row) => row.id === 'codex')?.state, 'FOUND');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
