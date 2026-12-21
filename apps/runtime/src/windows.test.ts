/** Windows适配合成验收；在POSIX主机验证协议、路径与拒绝边界，不把计划任务模拟当作Windows实机。 */
import { test, mock } from 'node:test';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { windowsOwned } from './windows-security.js';
import { repositoryRoot } from './source-bindings.js';
import { AnalysisFailure, isAnalysisFailureCode } from './analysis-failure.js';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveDevice } from './store.js';
import { manageWindowsService, windowsTaskArguments } from './windows-service.js';
import { programInvocation } from './platform-process.js';
import type { ServiceHost } from './service.js';

/** 验证本人任务可安装、暂停、恢复和卸载；保留配对，冲突或系统拒绝不能宣称成功。 */
await test('Windows用户任务生命周期仅修改本设备，凭证和配对保留', async () => {
  const home = mkdtempSync(join(tmpdir(), 'c2k-windows-service-'));
  let state = 'missing';
  const actions: string[] = [];
  /** @param binary 固定PowerShell路径 @param args 固定EncodedCommand参数 @returns 合成管理器事实，不执行OS任务 */
  function command(binary: string, args: string[]) {
    assert.match(binary, /powershell\.exe$/);
    const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
    const encoded = /FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(script)![1]!;
    const data = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    actions.push(data.action);
    assert.match(script, /LogonType Interactive/);
    assert.match(data.arguments, /WindowStyle Hidden/);
    assert.match(data.node, /powershell\.exe$/);
    assert.match(script, /RunLevel Limited/);
    assert.match(script, /ownership/);
    assert.equal(script.includes('synthetic-secret'), false);
    if (['install', 'start'].includes(data.action)) state = 'enabled';
    if (data.action === 'disable') state = 'disabled';
    if (data.action === 'remove') state = 'missing';
    return { code: 0, text: state };
  }
  const host: ServiceHost = {
    platform: 'win32',
    userHome: home,
    uid: process.getuid?.() ?? -1,
    node: process.execPath,
    entry: join(home, 'dist/service-entry.js'),
    path: '/synthetic/only',
    command,
  };
  try {
    saveDevice(home, {
      server: 'https://platform.example.test',
      id: '11111111-1111-4111-8111-111111111111',
      token: 's'.repeat(43),
      expiresAt: '2099-01-01T00:00:00Z',
    });
    assert.equal((await manageWindowsService(home, 'install', host)).autostart, 'login');
    assert.equal(
      (await manageWindowsService(home, 'status', { ...host, path: '/changed/path' })).autostart,
      'login',
    );
    assert.equal((await manageWindowsService(home, 'stop', host)).autostart, 'disabled');
    assert.equal((await manageWindowsService(home, 'start', host)).autostart, 'login');
    await assert.rejects(
      manageWindowsService(home, 'start', {
        ...host,
        command: () => ({ code: 1, text: 'secret-output' }),
      }),
      /计划任务操作失败/,
    );
    assert.equal((await manageWindowsService(home, 'uninstall', host)).installed, false);
    assert(existsSync(join(home, 'device.json')));
    assert.equal(existsSync(join(home, 'windows-service.json')), false);
    assert(actions.includes('disable'));
    assert(actions.includes('remove'));
    await assert.rejects(manageWindowsService(home, 'start', host), /先执行/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

/** 验证路径含空格、单引号和美元符号只作为JSON数据，不能成为PowerShell语法。 */
await test('计划任务参数编码隔离路径与脚本', () => {
  const value = "C:\\Users\\test's $profile\\node.exe";
  const args = windowsTaskArguments({
    name: 'test',
    marker: 'marker',
    node: value,
    arguments: '"entry with spaces"',
    action: 'status',
  });
  const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
  assert.equal(script.includes(value), false);
  assert.equal(script.includes('Invoke-Expression'), false);
});

/** 标准npm shim只映射到包内JS；不运行CMD原文，拒绝自定义脚本和越界入口。 */
await test('Windows npm shim解析使用包内Node并拒绝动态或越界入口', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-npm shim-'));
  try {
    const folder = join(root, 'node_modules/example/bin');
    mkdirSync(folder, { recursive: true });
    const entry = join(folder, 'cli.js');
    writeFileSync(entry, '// synthetic');
    const shim = join(root, 'codex.cmd');
    writeFileSync(shim, '@echo off\n"%dp0%\\node_modules\\example\\bin\\cli.js" %*');
    assert.deepEqual(programInvocation(shim, 'win32'), {
      executable: process.execPath,
      prefix: [realpathSync(entry)],
    });
    const native = join(folder, 'claude.exe');
    writeFileSync(native, 'synthetic PE placeholder');
    writeFileSync(shim, '"%dp0%\\node_modules\\example\\bin\\claude.exe" %*');
    assert.deepEqual(programInvocation(shim, 'win32'), {
      executable: realpathSync(native),
      prefix: [],
    });
    writeFileSync(shim, '@echo off\nnode "%UNTRUSTED%" %*');
    assert.throws(() => programInvocation(shim, 'win32'), /标准npm/);
    writeFileSync(shim, '"%dp0%\\node_modules\\..\\..\\outside.js" %*');
    assert.throws(() => programInvocation(shim, 'win32'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 捕获实际执行脚本，保证多路径先解析为变量、分批传输，且失败不会回传PowerShell正文。 */
await test('Windows来源多路径独立枚举并保留失败拒绝边界', () => {
  let fail = false;
  const batches: string[][] = [];
  const command = mock.method(
    childProcess,
    'execFileSync',
    (_binary: string, args: string[], options: { env: NodeJS.ProcessEnv }) => {
      const script = Buffer.from(args.at(-1)!, 'base64').toString('utf16le');
      assert.match(script, /\$paths = \$env:C2K_OWNER_PATHS \| ConvertFrom-Json/);
      assert.match(script, /foreach \(\$p in \$paths\)/);
      assert.match(script, /Get-Item -LiteralPath \$p/);
      assert.match(script, /ReparsePoint/);
      assert.match(script, /GetOwner/);
      const paths = JSON.parse(options.env.C2K_OWNER_PATHS!) as string[];
      batches.push(paths);
      for (const path of paths) assert.equal(script.includes(path), false);
      if (fail) throw Error('synthetic-private-error');
      return 'owner-ok\r\n';
    },
  );
  syncBuiltinESMExports();
  try {
    const paths = Array.from({ length: 18 }, (_, i) => `C:\\Users\\测试 空格'$\\repo-${i}`);
    windowsOwned(paths.slice(0, 1));
    windowsOwned(paths.slice(0, 2));
    windowsOwned(paths);
    assert.deepEqual(
      batches.map((b) => b.length),
      [1, 2, 16, 2],
    );
    assert.deepEqual(batches.slice(2).flat(), paths);
    fail = true;
    assert.throws(
      () => windowsOwned(paths.slice(0, 2)),
      (error: unknown) =>
        error instanceof Error && !error.message.includes('synthetic-private-error'),
    );
    assert.throws(() => windowsOwned(['\\\\server\\share']), /本机路径/);
  } finally {
    command.mock.restore();
    syncBuiltinESMExports();
  }
});

/** 在真实Windows PowerShell执行单路径、多路径与缺失节点校验；其他系统明确跳过。 */
await test('Windows实机来源属主校验兼容多路径', { skip: process.platform !== 'win32' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-owner-'));
  try {
    const git = join(root, '.git');
    mkdirSync(git);
    windowsOwned([root]);
    windowsOwned([git]);
    windowsOwned([root, git]);
    assert.throws(() => windowsOwned([root, join(root, 'missing')]));
    assert.equal(repositoryRoot(root), realpathSync(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** 仓库校验固定分类不再降级成资料转换错误，也不包含本机目录。 */
await test('仓库校验失败保持独立分类并隐藏路径', () => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-invalid-repo-'));
  try {
    assert.throws(
      () => repositoryRoot(root),
      (error: unknown) =>
        error instanceof AnalysisFailure &&
        error.code === 'REPOSITORY_INVALID' &&
        !error.message.includes(root),
    );
    assert.equal(isAnalysisFailureCode('REPOSITORY_INVALID'), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
