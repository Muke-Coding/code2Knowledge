/** 系统服务隔离验收；合成OS适配验证权限前提、安装回滚、多设备隔离与转义，不写用户真实服务目录。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  rmSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { manageService, type ServiceHost, type CommandResult } from './service.js';
import { servicePlan } from './service-plan.js';
import { saveDevice } from './store.js';
/** 合成管理器的可观察行为；不引入生产环境变量测试后门。 */
interface Fixture {
  /** 设备私有根。 */
  home: string;
  /** 本测试全部文件根。 */
  root: string;
  /** 固定无秘密OS上下文。 */
  host: ServiceHost;
  /** 本次调用列表，只含OS命令和无秘密路径。 */
  calls: string[][];
  /** Linux自启动前提，默认满足。 */
  state: {
    /** 是否满足Linux用户服务开机恢复前提。 */
    linger: boolean;
    /** 合成服务是否加载运行。 */
    active: boolean;
    /** 合成服务是否启用。 */
    enabled: boolean;
    /** 模拟管理器拒绝启动。 */
    failStart: boolean;
  };
}
/** @param platform 测试系统darwin/linux @returns 自动配对的隔离设备和合成OS管理器，调用者finally删除root */
function fixture(platform = 'linux'): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'c2k-service-test-'))),
    home = join(root, 'device');
  saveDevice(home, {
    id: randomUUID(),
    token: 'e'.repeat(43),
    server: 'http://127.0.0.1:1',
    expiresAt: new Date(Date.now() + 60000).toISOString(),
  });
  const calls: string[][] = [];
  const state = { linger: true, active: false, enabled: false, failStart: false };
  /** @param binary 受控工具名 @param args 不含秘密的OS参数 @returns 合成管理状态，不执行真实工具 */
  function command(binary: string, args: string[]): CommandResult {
    calls.push([binary, ...args]);
    if (binary.endsWith('loginctl')) return { code: 0, text: state.linger ? 'yes\n' : 'no\n' };
    if (args.includes('print-disabled')) return { code: 0, text: '' };
    if (args.includes('print'))
      return {
        code: args.at(-1)?.split('/').length === 2 || state.active ? 0 : 1,
        text: state.active ? 'pid = 123' : '',
      };
    if (args.includes('is-active')) return { code: state.active ? 0 : 3, text: '' };
    if (args.includes('is-enabled')) return { code: state.enabled ? 0 : 1, text: '' };
    if (args.includes('enable')) {
      state.enabled = true;
      if (args.includes('--now')) {
        if (state.failStart) return { code: 1, text: '' };
        state.active = true;
      }
    }
    if (args.includes('bootstrap') || args.includes('kickstart')) {
      if (state.failStart) return { code: 1, text: '' };
      state.active = true;
    }
    if (args.includes('stop') || args.includes('bootout')) state.active = false;
    if (args.includes('disable')) state.enabled = false;
    return { code: 0, text: '' };
  }
  return {
    root,
    home,
    state,
    calls,
    host: {
      platform,
      userHome: root,
      uid: process.getuid!(),
      node: '/usr/bin/node',
      entry: '/opt/c2k/service-entry.js',
      path: '/usr/bin:/bin',
      command,
    },
  };
}

await test('Linux必须有linger；安装可重复，停止保留自启动，卸载保留配对且不接触其他设备', async () => {
  const f = fixture();
  const plan = servicePlan({ ...f.host, home: f.home });
  try {
    f.state.linger = false;
    await assert.rejects(manageService(f.home, 'install', f.host), /linger/);
    assert.equal(existsSync(plan.file), false);
    f.state.linger = true;
    assert.equal((await manageService(f.home, 'install', f.host)).autostart, 'boot');
    assert.equal((await manageService(f.home, 'install', f.host)).loaded, true);
    assert.equal((await manageService(f.home, 'stop', f.host)).autostart, 'boot');
    assert.equal(f.state.active, false);
    await manageService(f.home, 'start', f.host);
    assert.equal(f.state.active, true);
    const other = servicePlan({ ...f.host, home: f.home + '-other' });
    mkdirSync(join(f.root, '.config/systemd/user'), { recursive: true });
    writeFileSync(other.file, 'unrelated', { mode: 0o600 });
    const result = await manageService(f.home, 'uninstall', f.host);
    assert.equal(result.installed, false);
    assert.equal(result.autostart, 'disabled');
    assert.equal(existsSync(join(f.home, 'device.json')), true);
    assert.equal(readFileSync(other.file, 'utf8'), 'unrelated');
    await manageService(f.home, 'uninstall', f.host);
    assert.equal(
      f.calls.some((args) => args.includes('sudo')),
      false,
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

await test('launchd加载/停止/恢复及新安装失败回滚；已有安装失败保留配置便于恢复', async () => {
  const f = fixture('darwin');
  const plan = servicePlan({ ...f.host, home: f.home });
  try {
    f.state.failStart = true;
    await assert.rejects(manageService(f.home, 'install', f.host));
    assert.equal(existsSync(plan.file), false);
    f.state.failStart = false;
    assert.equal((await manageService(f.home, 'install', f.host)).autostart, 'login');
    await manageService(f.home, 'stop', f.host);
    assert.equal(f.state.active, false);
    assert.equal(existsSync(plan.file), true);
    f.state.failStart = true;
    await assert.rejects(manageService(f.home, 'start', f.host));
    assert.equal(existsSync(plan.file), true);
    f.state.failStart = false;
    await manageService(f.home, 'start', f.host);
    assert.equal(f.state.active, true);
    await manageService(f.home, 'uninstall', f.host);
    assert.equal(existsSync(plan.file), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

await test('服务定义拒绝未知归属、符号链接、宽权限和安装路径漂移，不能误删文件', async () => {
  const f = fixture();
  const plan = servicePlan({ ...f.host, home: f.home });
  try {
    mkdirSync(join(f.root, '.config/systemd/user'), { recursive: true });
    writeFileSync(plan.file, 'other owner', { mode: 0o600 });
    await assert.rejects(manageService(f.home, 'install', f.host), /归属/);
    await assert.rejects(manageService(f.home, 'uninstall', f.host), /归属/);
    assert.equal(readFileSync(plan.file, 'utf8'), 'other owner');
    rmSync(plan.file);
    const target = join(f.root, 'target');
    writeFileSync(target, plan.content, { mode: 0o600 });
    symlinkSync(target, plan.file);
    await assert.rejects(manageService(f.home, 'install', f.host));
    assert.equal(readFileSync(target, 'utf8'), plan.content);
    rmSync(plan.file);
    writeFileSync(plan.file, plan.content, { mode: 0o644 });
    await assert.rejects(manageService(f.home, 'status', f.host));
    rmSync(plan.file);
    await manageService(f.home, 'install', f.host);
    await assert.rejects(
      manageService(f.home, 'install', { ...f.host, entry: '/different/entry.js' }),
      /路径已变化/,
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

await test('配置转义空格XML与systemd说明符，不含模型或设备凭证；Windows与控制字符明确拒绝', () => {
  const paths = {
    home: '/tmp/a b/$x%y',
    userHome: '/tmp/home',
    node: '/opt/node js/bin/node',
    entry: '/opt/a $b%/entry.js',
    platform: 'linux',
    path: '/usr/bin:$PATH',
  };
  const linux = servicePlan(paths);
  assert.ok(linux.content.includes('"/opt/a $$b%%/entry.js"'));
  assert.ok(linux.content.includes('"C2K_RUNTIME_HOME=/tmp/a b/$x%%y"'));
  assert.equal(linux.content.includes('token'), false);
  assert.equal(linux.content.includes('ANTHROPIC'), false);
  const mac = servicePlan({ ...paths, platform: 'darwin', entry: '/opt/a & b/<entry>.js' });
  assert.ok(mac.content.includes('a &amp; b/&lt;entry&gt;'));
  assert.ok(mac.content.includes('SuccessfulExit'));
  assert.throws(() => servicePlan({ ...paths, platform: 'win32' }), /Windows/);
  assert.throws(() => servicePlan({ ...paths, home: '/tmp/a\nb' }), /控制字符/);
});

await test('配置被手工移除仍能卸载已加载服务；未配对安装不写文件，同目录并发安装只接受一个', async () => {
  const f = fixture('darwin');
  const plan = servicePlan({ ...f.host, home: f.home });
  try {
    const results = await Promise.allSettled([
      manageService(f.home, 'install', f.host),
      manageService(f.home, 'install', f.host),
    ]);
    assert.equal(results.filter((value) => value.status === 'fulfilled').length, 1);
    assert.equal(results.filter((value) => value.status === 'rejected').length, 1);
    rmSync(plan.file);
    assert.equal(f.state.active, true);
    await manageService(f.home, 'uninstall', f.host);
    assert.equal(f.state.active, false);
    rmSync(join(f.home, 'device.json'));
    await assert.rejects(manageService(f.home, 'install', f.host));
    assert.equal(existsSync(plan.file), false);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});
