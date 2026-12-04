/** 私有设备真实Web/Java/CLI闭环；合成Git目录与临时设备凭证隔离，不读取客户代码，不输出配对或Bearer。 */
import { parsePlatform } from '@c2k/contracts';
import { expect, test, type Page } from '../platform-test.js';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { submitLogin } from '../platform-login.js';
import { navigateWorkspace } from '../platform-navigation.js';

/** CLI测试结果，不在断言中回显未经清洗的输出。 */
interface CliResult {
  /** 子进程退出码，取消或失败非零。 */
  code: number;
  /** 捕获文本，仅检查秘密是否泄露，不直接打印。 */
  output: string;
}

/** @param page 已登录页面 @returns 通过真实父菜单点击展开可用入口；不修改组件状态或权限。 */
async function expandNavigation(page: Page): Promise<void> {
  // 窄窗只展开图标栏；具体分组由真实导航辅助按目标页面展开，避免互斥地强制打开所有菜单。
  const expand = page.getByRole('button', { name: '展开导航', exact: true });
  if (await expand.count()) await expand.click();
}
/**
 * 本轮真实表单登录，取得会话，不注入Cookie。
 * @param page 隔离浏览器页面，不为空。
 * @returns 登录完成，无业务返回。
 */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await navigateWorkspace(page, '系统目录');
  await expandNavigation(page);
  await page.getByRole('link', { name: '设备管理', exact: true }).click();
  await expect(page.getByRole('heading', { name: '我的设备', exact: true })).toBeVisible();
}
/**
 * 执行真实Node CLI，秘密仅stdin传入，捕获输出只用于验证未泄漏；失败不把输出交给断言打印。
 * @param args CLI参数，不得含凭证，不为空。
 * @param home 独立设备私有目录，不为空。
 * @param input 标准输入，允许空字符串，配对码不得记录。
 * @returns 退出码和安全输出，不为空。
 */
async function cli(args: string[], home: string, input = ''): Promise<CliResult> {
  const child = spawn(process.execPath, ['apps/runtime/dist/cli.js', ...args], {
    env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (value) => {
    output += String(value);
  });
  child.stderr.on('data', (value) => {
    output += String(value);
  });
  child.stdin.end(input);
  const timeout = setTimeout(() => child.kill('SIGKILL'), 25000);
  try {
    const code = await new Promise<number>((done, reject) => {
      child.once('error', reject);
      child.once('exit', (value) => done(value ?? 1));
    });
    return { code, output };
  } finally {
    clearTimeout(timeout);
  }
}
/**
 * 验证复制提示出现与消退期间没有页面横向溢出或抽屉位移，兼容鼠标悬停及键盘聚焦。
 * @param page 已打开接入抽屉的页面，不为空。
 * @param selector 本轮复制按钮的唯一 CSS 选择器，不为空；不读取剪贴板或配对码。
 * @returns 复制反馈及布局检查通过，无业务返回。
 */
async function expectStableCopy(page: Page, selector: string): Promise<void> {
  const button = page.locator(selector);
  await button.scrollIntoViewIfNeeded();
  const before = await page.locator('.ant-drawer-content').boundingBox();
  await button.hover();
  await page.waitForTimeout(250);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await button.click();
  await expect(button).toHaveClass(/ant-typography-copy-success/);
  // 连续采样覆盖提示浮层的定位与进入动画，不在截图或断言中记录敏感内容。
  const stable = await page.evaluate(async () => {
    let fits = true;
    for (let frame = 0; frame < 30; frame++) {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      fits = fits && document.documentElement.scrollWidth <= innerWidth;
    }
    return fits;
  });
  expect(stable).toBe(true);
  expect(await page.locator('.ant-drawer-content').boundingBox()).toEqual(before);
}
for (const width of [380, 900, 1440]) {
  test(`${width}px设备空列表与配对抽屉`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await login(page);
    await expect(page.getByText('尚未接入设备', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `test-results/platform/devices-empty-${width}.png`,
      animations: 'disabled',
      fullPage: true,
    });
    await page.getByRole('button', { name: '接入设备', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: '接入私有设备' })).toBeVisible();
    await expect(page.locator('.ant-drawer-content')).toBeVisible();
    await expect(page.getByLabel('配对码', { exact: true })).toBeVisible();
    await expectStableCopy(page, '.runtime-copy-row button');
    await expectStableCopy(page, '.pair-code button');
    await page.locator('.ant-drawer-body').evaluate((element) => {
      element.scrollTop = 0;
    });
    await page.screenshot({
      path: `test-results/platform/pairing-first-steps-${width}.png`,
      animations: 'disabled',
      mask: [page.getByLabel('配对码', { exact: true })],
    });
    await expect(page.getByRole('radio')).toHaveCount(2);
    await page.getByText('Windows', { exact: true }).click();
    await expect(page.locator('.device-onboarding pre')).toContainText('install.ps1');
    await expect(page.locator('.device-onboarding pre')).toContainText('PowerShell');
    await expectStableCopy(page, '.runtime-copy-row button');
    await page.screenshot({
      path: `test-results/platform/windows-pairing-${width}.png`,
      animations: 'disabled',
      mask: [page.getByLabel('配对码', { exact: true })],
    });
    await expect(page.locator('.device-onboarding .ant-steps-item')).toHaveCount(2);
    await expect(page.getByText('安装并连接', { exact: true })).toBeVisible();
    await expect(page.getByText('任务执行与账号许可', { exact: true })).toHaveCount(0);
    await expect(page.locator('pre').filter({ hasText: 'enable-agent' })).toHaveCount(0);
    await page.getByRole('button', { name: '手动安装', exact: true }).click();
    const maintenance = page.getByRole('dialog', { name: '设备维护', exact: true });
    await expect(maintenance).toBeVisible();
    await expect(
      maintenance.getByRole('button', { name: '下载运行时', exact: true }),
    ).toBeDisabled();
    await maintenance.getByRole('combobox', { name: '下载平台', exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    await page.getByTitle('macOS · Apple 芯片', { exact: true }).click();
    await expect(
      maintenance.getByRole('link', { name: '下载运行时', exact: true }),
    ).toHaveAttribute('href', '/downloads/c2k-runtime-darwin-arm64.tar.gz');
    if (width === 1440) {
      const download = await page.request.get('/downloads/c2k-runtime-darwin-arm64.tar.gz');
      expect(download.status()).toBe(200);
      expect(download.headers()['content-encoding']).toBeUndefined();
      const checksum = await (
        await page.request.get('/downloads/c2k-runtime-darwin-arm64.sha256')
      ).text();
      expect(
        createHash('sha256')
          .update(await download.body())
          .digest('hex'),
      ).toBe(checksum.split(' ')[0]);
    }
    await maintenance.getByRole('combobox', { name: '下载平台', exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    await page.getByTitle('Windows · x64', { exact: true }).click();
    await expect(
      maintenance.getByRole('link', { name: '下载运行时', exact: true }),
    ).toHaveAttribute('href', '/downloads/c2k-runtime-win-x64.zip');
    await expect(maintenance.locator('code').first()).toContainText('.\\c2k-runtime.cmd');
    await maintenance.getByText('后台服务', { exact: true }).click();
    await expect(maintenance.locator('code').filter({ hasText: 'service stop' })).toBeVisible();
    await page.screenshot({
      path: `test-results/platform/device-maintenance-${width}.png`,
      animations: 'disabled',
      mask: [page.getByLabel('配对码', { exact: true })],
    });
    await page.keyboard.press('Escape');
    await expect(maintenance).not.toBeVisible();
    await expect(page.getByRole('dialog', { name: '接入私有设备', exact: true })).toBeVisible();
    // 配对原码禁止进入截图及持久化测试附件，截图时遮盖原码区域。
    await page.screenshot({
      path: `test-results/platform/pairing-${width}.png`,
      animations: 'disabled',
      mask: [page.getByLabel('配对码', { exact: true })],
    });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).not.toBeVisible();
    await expect(page.getByRole('button', { name: '接入设备', exact: true })).toBeFocused();
  });
}
test('真实CLI在隔离合成仓库配对/心跳/停止/重连/撤销，设备不改仓库', async ({ page }) => {
  test.setTimeout(90000);
  const directory = mkdtempSync(join(tmpdir(), 'c2k-device-e2e-'));
  const home = join(directory, 'device');
  const repository = join(directory, 'repo');
  mkdirSync(repository);
  execFileSync('git', ['init', '-q', repository]);
  const before = execFileSync('git', ['-C', repository, 'status', '--porcelain'], {
    encoding: 'utf8',
  });
  let daemon: ReturnType<typeof spawn> | undefined;
  try {
    await login(page);
    await page.getByRole('button', { name: '接入设备', exact: true }).click();
    await expect(page.getByLabel('配对码', { exact: true })).toBeVisible();
    const code = (await page.getByLabel('配对码', { exact: true }).textContent()) ?? '';
    const paired = await cli(
      ['connect', '--server', 'http://127.0.0.1:15173', '--name', '本机隔离测试设备'],
      home,
      code,
    );
    expect(paired.code).toBe(0);
    expect(paired.output.includes(code)).toBe(false);
    const raw = readFileSync(join(home, 'device.json'), 'utf8');
    const saved = JSON.parse(raw);
    const token = saved.token;
    expect(paired.output.includes(token)).toBe(false);
    expect(
      (
        await cli(
          ['connect', '--server', 'http://127.0.0.1:15173', '--name', '重复配对'],
          home,
          code,
        )
      ).code,
    ).toBe(1);
    await page.getByRole('button', { name: '稍后继续', exact: true }).click();
    await expect(page.getByText('本机隔离测试设备', { exact: true })).toBeVisible();
    await expect(page.getByText('离线', { exact: true })).toBeVisible();
    // 模拟在创建锁目录后尚未写元数据便崩溃的残留；新实例必须安全恢复。
    mkdirSync(join(home, 'running'), { mode: 0o700 });
    const once = await cli(['start', '--once'], home);
    expect(once.code).toBe(0);
    expect(once.output.includes(token)).toBe(false);
    await expect(page.getByText('在线', { exact: true })).toBeVisible({ timeout: 10000 });
    await page.reload();
    await expect(page.getByText('本机隔离测试设备', { exact: true })).toBeVisible();
    await expect(page.getByText('在线', { exact: true })).toBeVisible();
    const response = await page.request.get('/api/v1/devices');
    const devices = await response.json();
    expect(devices.length).toBe(1);
    expect(parsePlatform('Device', devices[0]).status).toBe('ONLINE');
    const inventory = parsePlatform(
      'AgentInventory',
      await (await page.request.get(`/api/v1/devices/${saved.id}/runtimes`)).json(),
    );
    expect(inventory.scannedAt).not.toBe('');
    expect(JSON.parse(inventory.agents)).toHaveLength(4);
    expect(inventory.agents.includes('executable')).toBe(false);
    expect(inventory.agents.includes(token)).toBe(false);
    await page
      .locator('.collection-surface')
      .getByRole('button', { name: 'CLI', exact: true })
      .click();
    await expect(page.getByRole('dialog', { name: '设备 CLI', exact: true })).toBeVisible();
    await expect(page.locator('.device-agents')).toBeVisible();
    await page.keyboard.press('Escape');
    expect(JSON.stringify(devices).includes(token)).toBe(false);
    daemon = spawn(process.execPath, [resolve('apps/runtime/dist/cli.js'), 'start'], {
      cwd: repository,
      env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    daemon.stdout?.on('data', (value) => {
      log += String(value);
    });
    daemon.stderr?.on('data', (value) => {
      log += String(value);
    });
    const exited = new Promise<number>((done) => daemon?.once('exit', (value) => done(value ?? 1)));
    await expect.poll(() => existsSync(join(home, 'running', 'process.json'))).toBe(true);
    expect((await cli(['start', '--once'], home)).code).toBe(1);
    expect(JSON.parse((await cli(['status'], home)).output).running).toBe(true);
    expect((await cli(['stop'], home)).code).toBe(0);
    expect(await exited).toBe(0);
    expect(log.includes(token)).toBe(false);
    expect(JSON.parse((await cli(['status'], home)).output).running).toBe(false);
    expect((await cli(['start', '--once'], home)).code).toBe(0);
    // SIGKILL残留锁元数据不应永久阻塞；两个同时恢复的实例仍只允许一个运行。
    const crashed = spawn(process.execPath, [resolve('apps/runtime/dist/cli.js'), 'start'], {
      env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
      stdio: 'ignore',
    });
    const crashExit = new Promise((done) => crashed.once('exit', done));
    await expect.poll(() => existsSync(join(home, 'running', 'process.json'))).toBe(true);
    crashed.kill('SIGKILL');
    await crashExit;
    const racers = [0, 1].map(() =>
      spawn(process.execPath, [resolve('apps/runtime/dist/cli.js'), 'start'], {
        env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
        stdio: 'ignore',
      }),
    );
    const results = racers.map(
      (child) => new Promise<number>((done) => child.once('exit', (value) => done(value ?? 1))),
    );
    try {
      expect(await Promise.race(results)).toBe(1);
      await expect
        .poll(async () => JSON.parse((await cli(['status'], home)).output).running)
        .toBe(true);
      expect((await cli(['stop'], home)).code).toBe(0);
      expect((await Promise.all(results)).sort()).toEqual([0, 1]);
    } finally {
      for (const child of racers) child.kill('SIGTERM');
    }
    // 父CLI真实退出后后台仍在线；服务端撤销须让后台退出，不能只验证模拟心跳。
    const background = await cli(['start', '--background'], home);
    expect(background.code).toBe(0);
    expect(background.output.includes(token)).toBe(false);
    expect(JSON.parse((await cli(['status'], home)).output).running).toBe(true);
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: `test-results/platform/device-online-${width}.png`,
        animations: 'disabled',
        fullPage: true,
      });
    }
    await page.getByRole('button', { name: '切换深色', exact: true }).click();
    await page.screenshot({
      path: 'test-results/platform/device-agents-dark.png',
      animations: 'disabled',
      fullPage: true,
    });
    await page.getByRole('button', { name: '切换浅色', exact: true }).click();
    await page.getByRole('button', { name: '撤销', exact: true }).click();
    await page.getByRole('button', { name: '撤销', exact: true }).last().click();
    await expect(page.getByText('已失效', { exact: true })).toBeVisible();
    await expect
      .poll(async () => JSON.parse((await cli(['status'], home)).output).running, {
        timeout: 15000,
      })
      .toBe(false);
    const refused = await cli(['start', '--once'], home);
    expect(refused.code).toBe(1);
    expect(refused.output.includes(token)).toBe(false);
    // 已失效登记仍可删除；确认取消不改变登记，成功后刷新也不得恢复。
    await page
      .locator('.collection-surface')
      .getByRole('button', { name: '删除', exact: true })
      .click();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(
      page.locator('.delete-confirm').getByText('确认删除？', { exact: true }),
    ).not.toBeVisible();
    await expect(page.getByText('本机隔离测试设备', { exact: true })).toBeVisible();
    await page
      .locator('.collection-surface')
      .getByRole('button', { name: '删除', exact: true })
      .click();
    await page.getByRole('button', { name: '删除', exact: true }).last().click();
    await expect(page.getByText('尚未接入设备', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText('尚未接入设备', { exact: true })).toBeVisible();
    expect(
      execFileSync('git', ['-C', repository, 'status', '--porcelain'], { encoding: 'utf8' }),
    ).toBe(before);
  } finally {
    daemon?.kill('SIGTERM');
    if (existsSync(join(home, 'running'))) {
      await cli(['stop'], home);
      await expect.poll(() => existsSync(join(home, 'running')), { timeout: 10000 }).toBe(false);
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

// 在线删除覆盖真实后台认证失效、失败保留、窄屏确认和刷新持久性；不使用客户仓库或凭证。
test('在线设备删除确认、失败重试和后台退出', async ({ page }) => {
  test.setTimeout(60000);
  const directory = mkdtempSync(join(tmpdir(), 'c2k-device-delete-'));
  const home = join(directory, 'device');
  try {
    await login(page);
    await page.getByRole('button', { name: '接入设备', exact: true }).click();
    await expect(page.getByLabel('配对码', { exact: true })).toBeVisible();
    const code = (await page.getByLabel('配对码', { exact: true }).textContent()) ?? '';
    expect(
      (
        await cli(
          ['connect', '--server', 'http://127.0.0.1:15173', '--name', '待删除在线设备'],
          home,
          code,
        )
      ).code,
    ).toBe(0);
    expect((await cli(['start', '--background'], home)).code).toBe(0);
    await expect(page.getByText('设备已连接', { exact: true })).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: '查看设备', exact: true }).click();
    await expect(page.getByText('在线', { exact: true })).toBeVisible();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await page
        .locator('.collection-surface')
        .getByRole('button', { name: '删除', exact: true })
        .click();
      await expect(
        page.locator('.delete-confirm').getByText('确认删除？', { exact: true }),
      ).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await expect(page.locator('.ant-popover')).not.toHaveClass(/zoom.*enter/);
      await expect(page.locator('.ant-popover')).toHaveCSS('opacity', '1');
      await page.screenshot({
        path: `test-results/platform/device-delete-${width}.png`,
        animations: 'allow',
        fullPage: true,
      });
      await page.getByRole('button', { name: '取消', exact: true }).click();
      await expect(
        page.locator('.delete-confirm').getByText('确认删除？', { exact: true }),
      ).not.toBeVisible();
    }
    // 单次服务端失败不应乐观移除设备，随后真实请求可重试成功。
    await page.route(
      '**/api/v1/devices/*/registration',
      (route) =>
        route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ message: '测试临时不可用' }),
        }),
      { times: 1 },
    );
    await page
      .locator('.collection-surface')
      .getByRole('button', { name: '删除', exact: true })
      .click();
    await page.getByRole('button', { name: '删除', exact: true }).last().click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByText('待删除在线设备', { exact: true })).toBeVisible();
    await page
      .locator('.collection-surface')
      .getByRole('button', { name: '删除', exact: true })
      .click();
    await page.getByRole('button', { name: '删除', exact: true }).last().click();
    await expect(page.getByText('尚未接入设备', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '刷新设备', exact: true })).toBeFocused();
    await expect
      .poll(async () => JSON.parse((await cli(['status'], home)).output).running, {
        timeout: 15000,
      })
      .toBe(false);
    expect((await cli(['start', '--once'], home)).code).toBe(1);
    await page.reload();
    await expect(page.getByText('尚未接入设备', { exact: true })).toBeVisible();
  } finally {
    if (existsSync(join(home, 'running'))) {
      await cli(['stop'], home);
      await expect.poll(() => existsSync(join(home, 'running')), { timeout: 10000 }).toBe(false);
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

test('实际安装脚本经TTY配对、下载校验和独立launchd服务后自动发现，错误配对返回恢复命令', async ({
  page,
}) => {
  test.setTimeout(100000);
  const root = mkdtempSync(join(tmpdir(), 'c2k-installer-live-'));
  const home = join(root, 'device'),
    install = join(root, 'runtime with spaces');
  const bin = join(root, 'without-node');
  mkdirSync(bin);
  const marker = join(root, 'system-node-called');
  writeFileSync(join(bin, 'node'), `#!/bin/sh\nprintf called > '${marker}'\nexit 99\n`, {
    mode: 0o700,
  });
  const installPath = bin + ':/usr/bin:/bin:/usr/sbin:/sbin';
  try {
    await login(page);
    await page.getByRole('button', { name: '接入设备', exact: true }).click();
    const code = await page.getByLabel('配对码', { exact: true }).textContent();
    expect(Boolean(code)).toBe(true);
    const child = spawn('python3', ['verification/run-installer-pty.py'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let result = '';
    child.stdout.on('data', (chunk) => {
      result += String(chunk);
    });
    child.stdin.end(
      JSON.stringify({
        script: resolve('apps/web/public/downloads/install.sh'),
        server: 'http://127.0.0.1:15173',
        home,
        install,
        code,
        path: installPath,
      }),
    );
    expect(await new Promise((done) => child.once('exit', done))).toBe(0);
    const outcome = JSON.parse(result);
    expect(outcome.exit).toBe(0);
    expect(outcome.prompted).toBe(true);
    expect(outcome.leaked).toBe(false);
    expect(existsSync(marker)).toBe(false);
    const plistFile = join(
      homedir(),
      'Library/LaunchAgents',
      'com.code2knowledge.runtime.' +
        createHash('sha256').update(realpathSync(home)).digest('hex').slice(0, 20) +
        '.plist',
    );
    expect(
      readFileSync(plistFile, 'utf8').includes(join(realpathSync(install), 'node/bin/node')),
    ).toBe(true);
    await expect(page.getByText('设备已连接', { exact: true })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('等待设备自动扫描 CLI', { exact: true })).toHaveCount(0, {
      timeout: 10000,
    });
    await page.screenshot({
      path: 'test-results/platform/device-install-success.png',
      animations: 'disabled',
      mask: [page.getByLabel('配对码', { exact: true })],
    });
    await page.getByRole('button', { name: '查看设备', exact: true }).click();
    const credential = JSON.parse(readFileSync(join(home, 'device.json'), 'utf8'));
    const snapshot = parsePlatform(
      'AgentInventory',
      await (await page.request.get(`/api/v1/devices/${credential.id}/runtimes`)).json(),
    );
    expect(snapshot.scannedAt).not.toBe('');
    const failed = spawn('python3', ['verification/run-installer-pty.py'], {
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    let failedResult = '';
    failed.stdout.on('data', (chunk) => {
      failedResult += String(chunk);
    });
    failed.stdin.end(
      JSON.stringify({
        script: resolve('apps/web/public/downloads/install.sh'),
        server: 'http://127.0.0.1:15173',
        home: join(root, 'failed-device'),
        install: join(root, 'failed-install'),
        code: 'z'.repeat(43),
        path: installPath,
      }),
    );
    expect(await new Promise((done) => failed.once('exit', done))).toBe(0);
    const recovery = JSON.parse(failedResult);
    expect(recovery.exit).toBe(1);
    expect(recovery.prompted).toBe(true);
    expect(recovery.leaked).toBe(false);
    expect(recovery.recovery).toBe(true);
    const stop = spawn(join(install, 'c2k-runtime'), ['service', 'uninstall'], {
      env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
      stdio: 'ignore',
    });
    expect(await new Promise((done) => stop.once('exit', done))).toBe(0);
    const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
    expect(
      (
        await page.request.delete(`/api/v1/devices/${credential.id}/registration`, {
          headers: { [csrf.headerName]: csrf.token },
        })
      ).status(),
    ).toBe(204);
  } finally {
    if (existsSync(join(home, 'device.json'))) {
      const child = spawn(join(install, 'c2k-runtime'), ['service', 'uninstall'], {
        env: { PATH: process.env.PATH, C2K_RUNTIME_HOME: home },
        stdio: 'ignore',
      });
      await new Promise((done) => child.once('exit', done));
    }
    rmSync(root, { recursive: true, force: true });
  }
});

test('同账号第二次发码的设备不能使原配对抽屉误报连接成功', async ({ page }) => {
  const root = mkdtempSync(join(tmpdir(), 'c2k-pairing-correlation-'));
  try {
    await login(page);
    await page.getByRole('button', { name: '接入设备', exact: true }).click();
    await expect(page.getByLabel('配对码', { exact: true })).toBeVisible();
    const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
    const second = parsePlatform(
      'Pairing',
      await (
        await page.request.post('/api/v1/devices/pairings', {
          headers: { [csrf.headerName]: csrf.token },
        })
      ).json(),
    );
    expect(
      (
        await cli(
          ['connect', '--server', 'http://127.0.0.1:15173', '--name', '其他配对创建的设备'],
          root,
          second.code,
        )
      ).code,
    ).toBe(0);
    expect((await cli(['start', '--once'], root)).code).toBe(0);
    await expect(page.getByText('配对码已失效，请重新生成', { exact: true })).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText('设备已连接', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('配对码', { exact: true })).toHaveCount(0);
    const saved = JSON.parse(readFileSync(join(root, 'device.json'), 'utf8'));
    expect(
      (
        await page.request.delete(`/api/v1/devices/${saved.id}/registration`, {
          headers: { [csrf.headerName]: csrf.token },
        })
      ).status(),
    ).toBe(204);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
