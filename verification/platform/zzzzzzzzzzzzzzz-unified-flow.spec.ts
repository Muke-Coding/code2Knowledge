/** 统一工作路径真实浏览器验收；只使用合成来源、设备与账号，不访问客户仓库或真实模型。 */
import { test, expect, type Page, type BrowserContext } from '../platform-test.js';
import { parsePlatform, permissionPrerequisites } from '@c2k/contracts';
import { submitLogin } from '../platform-login.js';
import { memberAssignments } from '../member-fixture.js';

/** 合成管理员登录取得的短期会话，仅在当前测试进程内复用，不落盘。 */
let cookies: Awaited<ReturnType<BrowserContext['cookies']>> | null = null;
/** @param page 独立浏览器页面 @returns 通过真实认证进入平台，不修改权限或注入伪造身份 */
async function login(page: Page): Promise<void> {
  if (cookies) {
    await page.context().addCookies(cookies);
    await page.goto('/workorders');
    return;
  }
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  cookies = await page.context().cookies();
}
/** @param page 已认证页面 @param path 同源写入地址 @param data 合成业务输入 @param method 默认POST，授权与草稿使用PUT @param status 预期HTTP状态 @returns 成功JSON；204为空，不输出凭证 */
async function write(
  page: Page,
  path: string,
  data: object,
  method = 'POST',
  status = 201,
): Promise<unknown> {
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  const response = await page.request.fetch(path, {
    method,
    headers: { [csrf.headerName]: csrf.token },
    data,
  });
  expect(response.status()).toBe(status);
  return status === 204 ? null : response.json();
}
/** @param page 当前界面 @param name 合成截图名称 @returns 三尺寸截图及页面无横向溢出断言，数据不含客户内容 */
async function capture(page: Page, name: string): Promise<void> {
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      document.querySelector('.main-content')?.scrollTo(0, 0);
    });
    await page.screenshot({
      fullPage: true,
      path: `test-results/platform/unified-${name}-${width}.png`,
      animations: 'disabled',
    });
  }
}

test('统一准备表单：不完整草稿可保存，直接执行失败保留同一对象，再次执行不重复创建', async ({
  page,
}) => {
  test.setTimeout(90000);
  await login(page);
  await page.goto('/workorders');
  await expect(page.getByRole('button', { name: '待我审核', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '新建工单', exact: true }).click();
  await page.getByLabel('工单名称', { exact: true }).fill('统一未完草稿');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page).toHaveURL(/workorder=/);
  await expect(page.getByText('草稿已保存，可继续编辑或开始逆向', { exact: true })).toBeVisible();
  await expect(page.getByLabel('工单名称', { exact: true })).toHaveValue('统一未完草稿');
  await expect(page.getByRole('button', { name: '开始逆向', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '管理仓库', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '返回列表', exact: true }).click();
  const system = parsePlatform(
    'CatalogSystem',
    await write(page, '/api/v1/systems', { name: '统一执行系统' }),
  );
  const source = parsePlatform(
    'Source',
    await write(page, '/api/v1/sources', {
      name: '统一直接执行仓库',
      kind: 'REPOSITORY',
      locator: 'https://example.invalid/unified.git',
      branch: 'main',
      enabled: true,
      systemIds: [system.id],
    }),
  );
  const pair = parsePlatform('Pairing', await write(page, '/api/v1/devices/pairings', {}));
  const response = await page.request.post('/runtime/v1/pair', {
    data: { code: pair.code, name: '统一执行设备', os: 'test', arch: 'test', version: '1' },
  });
  expect(response.status()).toBe(201);
  const device = parsePlatform('DeviceCredential', await response.json());
  expect(
    (
      await page.request.post('/runtime/v1/inventory', {
        headers: { Authorization: `Bearer ${device.token}` },
        data: {
          agents: ['claude', 'codex', 'opencode', 'codebuddy'].map((id) => ({
            id,
            state: id === 'codex' ? 'FOUND' : 'NOT_FOUND',
            version: id === 'codex' ? '0.162.1' : '',
          })),
        },
      })
    ).status(),
  ).toBe(200);
  await page.getByRole('button', { name: '新建工单', exact: true }).click();
  await page.getByLabel('工单名称', { exact: true }).fill('统一直接执行');
  await page.getByLabel('业务范围', { exact: true }).fill('合成业务流程，不调用真实模型');
  const labels = await page.locator('.ant-form-item-label').allTextContents();
  await page.getByRole('searchbox', { name: '搜索工单来源', exact: true }).fill(source.name);
  await page.getByRole('searchbox', { name: '搜索工单来源', exact: true }).press('Enter');
  await page.getByRole('row').filter({ hasText: source.name }).getByRole('checkbox').check();
  await page.getByRole('combobox', { name: '执行设备', exact: true }).click();
  await page.getByTitle(/^统一执行设备 · (在线|离线)$/).click();
  await page.getByRole('combobox', { name: '执行 CLI', exact: true }).click();
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: 'Codex' })
    .click();
  await capture(page, 'prepare');
  // 明确注入执行失败，保存仍走真实Java；验证平台不抹掉已保存输入，也不生成第二份工单。
  await page.route('**/api/v1/workorders/*/execute', (route) =>
    route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'FORBIDDEN', message: '合成执行拒绝' }),
    }),
  );
  await page.getByRole('button', { name: '开始逆向', exact: true }).click();
  await expect(page).toHaveURL(/workorder=/);
  const savedUrl = page.url();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('业务范围', { exact: true })).toHaveValue(
    '合成业务流程，不调用真实模型',
  );
  expect(await page.locator('.ant-form-item-label').allTextContents()).toEqual(labels);
  await page.reload();
  await expect(page.getByLabel('工单名称', { exact: true })).toHaveValue('统一直接执行');
  await page.unroute('**/api/v1/workorders/*/execute');
  await page.getByRole('button', { name: '开始逆向', exact: true }).click();
  await expect(page.getByText('等待设备', { exact: true }).first()).toBeVisible();
  await expect(page).toHaveURL(savedUrl);
});

test('资源统一入口：全部来源、系统筛选、上下文登记及目录抽屉', async ({ page }) => {
  test.setTimeout(90000);
  await login(page);
  const first = parsePlatform(
    'CatalogSystem',
    await write(page, '/api/v1/systems', { name: '统一商品系统' }),
  );
  const second = parsePlatform(
    'CatalogSystem',
    await write(page, '/api/v1/systems', { name: '统一交易系统' }),
  );
  for (const system of [first, second])
    await write(page, '/api/v1/sources', {
      name: `${system.name}仓库`,
      kind: 'REPOSITORY',
      locator: `https://example.invalid/${system.id}.git`,
      branch: 'main',
      enabled: true,
      systemIds: [system.id],
    });
  await page.goto('/systems');
  if (await page.getByRole('button', { name: '展开导航', exact: true }).count())
    await page.getByRole('button', { name: '展开导航', exact: true }).click();
  const menu = page.getByRole('navigation', { name: '主导航' });
  await expect(menu.locator('a[href="/sources"]')).toHaveCount(0);
  await expect(page.getByRole('row').filter({ hasText: `${first.name}仓库` })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: `${second.name}仓库` })).toBeVisible();
  await page.getByRole('combobox', { name: '筛选所属系统', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.getByRole('combobox', { name: '筛选所属系统', exact: true }).fill(first.name);
  await page
    .locator('.ant-select-dropdown:visible .ant-select-item-option')
    .filter({ hasText: first.name })
    .click();
  await expect(page).toHaveURL(new RegExp(`system=${first.id}`));
  await expect(page.getByRole('row').filter({ hasText: `${first.name}仓库` })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: `${second.name}仓库` })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('row').filter({ hasText: `${first.name}仓库` })).toBeVisible();
  await page.getByRole('button', { name: '登记仓库', exact: true }).click();
  await expect(page.getByRole('dialog').getByText(first.name, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await capture(page, 'resources');
  await page.getByRole('button', { name: '管理系统', exact: true }).click();
  const directory = page.getByRole('dialog', { name: '系统目录', exact: true });
  await expect(directory).toBeVisible();
  await directory.getByLabel('搜索系统', { exact: true }).fill(second.name);
  await directory.getByLabel('搜索系统', { exact: true }).press('Enter');
  await directory.getByRole('button', { name: second.name, exact: true }).click();
  await expect(directory).not.toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: `${second.name}仓库` })).toBeVisible();
});

test('目录与来源独立授权：有来源授权无系统对象授权的成员仍能从统一入口读取获准来源', async ({
  page,
  browser,
}) => {
  test.setTimeout(90000);
  await login(page);
  const initial = await memberAssignments(page);
  const member = parsePlatform(
    'Member',
    await write(page, '/api/v1/members', {
      username: 'unified-source-only',
      displayName: '统一入口合成成员',
      password: 'Test-Only-Password-2026',
      ...initial,
    }),
  );
  const role = parsePlatform(
    'Role',
    await write(page, '/api/v1/roles', {
      name: '统一来源独立角色',
      permissions: permissionPrerequisites(['catalog.read', 'source.analyze']),
    }),
  );
  await write(
    page,
    `/api/v1/members/${member.id}/roles`,
    { roleIds: [role.id], revision: 0 },
    'PUT',
    204,
  );
  const system = parsePlatform(
    'CatalogSystem',
    await write(page, '/api/v1/systems', { name: '未授予目录的系统' }),
  );
  const source = parsePlatform(
    'Source',
    await write(page, '/api/v1/sources', {
      name: '独立已授权来源',
      kind: 'REPOSITORY',
      locator: 'https://example.invalid/independent.git',
      branch: 'main',
      enabled: true,
      systemIds: [system.id],
    }),
  );
  await write(
    page,
    `/api/v1/sources/${source.id}/grants/true`,
    { memberId: member.id, revision: source.revision },
    'PUT',
    204,
  );
  const context = await browser.newContext();
  const user = await context.newPage();
  try {
    await user.goto('http://127.0.0.1:15173');
    await user.getByLabel('登录名', { exact: true }).fill(member.username);
    await user.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
    await submitLogin(user);
    await user.goto('http://127.0.0.1:15173/systems');
    await expect(user.getByRole('row').filter({ hasText: source.name })).toBeVisible();
    expect((await user.request.get(`/api/v1/systems/${system.id}`)).status()).toBe(404);
    await expect(user.getByRole('button', { name: '登记仓库', exact: true })).toHaveCount(0);
    await expect(user.getByRole('button', { name: '分析授权', exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
