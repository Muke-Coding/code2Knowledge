/** 两批工作流验收；真实Java接口构造隔离来源/产物，验证系统组织不复制来源、业务名称和审核分流，不调用模型。 */
import { test, expect, type Page } from '../platform-test.js';
import { parsePlatform } from '@c2k/contracts';
import { memberAssignments } from '../member-fixture.js';
import { submitLogin } from '../platform-login.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
/** @param page 已隔离浏览器 @returns 使用真实登录表单建立会话，不注入认证状态 */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
}
/** @param page 已登录页面 @param path 固定同源API @param data 合成输入 @param expected HTTP预期状态，默认201 @returns 创建响应；失败立即中断，不输出秘密 */
async function create(page: Page, path: string, data: object, expected = 201): Promise<unknown> {
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  const response = await page.request.post(path, {
    data,
    headers: { [csrf.headerName]: csrf.token },
  });
  expect(response.status()).toBe(expected);
  return expected === 204 ? null : response.json();
}
/** @param page 当前页面 @param name 不含客户内容的截图标识 @returns 三窗口下均不得出现页面级横向溢出；表格内部滚动允许 */
async function capture(page: Page, name: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.screenshot({
    path: `test-results/platform/workflow-${name}.png`,
    fullPage: true,
    animations: 'disabled',
  });
}

test('两批工作流：系统内成果、来源、任务归并，跨系统来源复用和浏览器历史', async ({ page }) => {
  test.setTimeout(90000);
  await login(page);
  const system = parsePlatform(
    'CatalogSystem',
    await create(page, '/api/v1/systems', {
      name: '工作流验收系统甲',
      description: '隔离合成系统',
    }),
  );
  const other = parsePlatform(
    'CatalogSystem',
    await create(page, '/api/v1/systems', { name: '工作流验收系统乙' }),
  );
  const source = parsePlatform(
    'Source',
    await create(page, '/api/v1/sources', {
      name: '跨系统共享来源',
      kind: 'REPOSITORY',
      locator: 'https://example.invalid/workflow.git',
      branch: 'main',
      enabled: true,
      systemIds: [system.id, other.id],
    }),
  );
  for (const current of [system, other]) {
    await page.goto(`/systems?system=${current.id}&section=sources`);
    await expect(page.getByRole('region', { name: '系统管理', exact: true })).toBeVisible();
    await expect(page.getByText(source.name, { exact: true })).toBeVisible();
    const records = parsePlatform(
      'SourcePage',
      await (await page.request.get(`/api/v1/sources?systemId=${current.id}`)).json(),
    );
    expect(records.total).toBe(1);
    expect(records.items[0]?.id).toBe(source.id);
  }
  await page.goto(`/systems?system=${system.id}`);
  await expect(page.getByRole('radiogroup', { name: '系统内容分类', exact: true })).toHaveCount(0);
  for (const dark of [false, true]) {
    if (dark) await page.getByRole('button', { name: '切换深色', exact: true }).click();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await capture(page, `system-${dark ? 'dark' : 'light'}-${width}`);
    }
  }
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByText(source.name, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '切换浅色', exact: true }).click();
  await page.getByRole('combobox', { name: '筛选所属系统', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText(other.name, { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`system=${other.id}`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`system=${system.id}`));
  await expect(page.getByText(source.name, { exact: true })).toBeVisible();
  // 历史系统任务深链接仍受目录和任务双重鉴权；新资源页面不再提供重复创建入口。
  await expect(page.getByRole('button', { name: '创建逆向', exact: true })).toHaveCount(0);
  await page.goto(`/systems?system=${system.id}&section=tasks`);
  await expect(page.getByLabel('搜索逆向任务', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '创建逆向', exact: true }).click();
  await expect(page.getByRole('radio', { name: '当前系统', exact: true })).toBeChecked();
  await page.getByRole('radio', { name: '全部授权来源', exact: true }).check();
  await expect(page.getByRole('radio', { name: '全部授权来源', exact: true })).toBeChecked();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.goto(`/systems?system=${system.id}`);
  await page.route('**/api/v1/sources?**', (route) => route.abort());
  await page.reload();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText(source.name, { exact: true })).toHaveCount(0);
  await page.unroute('**/api/v1/sources?**');
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.getByText(source.name, { exact: true })).toBeVisible();
});

test('两批工作流：业务名称、成果深链接、审核待办与提交记录及状态过滤', async ({ page }) => {
  test.setTimeout(90000);
  await login(page);
  const temporary = mkdtempSync(join(tmpdir(), 'c2k-flow-ui-'));
  try {
    const system = parsePlatform(
      'CatalogSystem',
      await create(page, '/api/v1/systems', { name: '成果审核归并系统' }),
    );
    const source = parsePlatform(
      'Source',
      await create(page, '/api/v1/sources', {
        name: '成果归并来源',
        kind: 'REPOSITORY',
        locator: 'https://example.invalid/result.git',
        branch: 'main',
        enabled: true,
        systemIds: [system.id],
      }),
    );
    const pairing = parsePlatform('Pairing', await create(page, '/api/v1/devices/pairings', {}));
    const paired = await page.request.post('/runtime/v1/pair', {
      data: { code: pairing.code, name: '工作流测试设备', os: 'test', arch: 'test', version: '1' },
    });
    expect(paired.status()).toBe(201);
    const device = parsePlatform('DeviceCredential', await paired.json());
    const archive = join(temporary, 'knowledge.zip');
    execFileSync(
      '/usr/bin/zip',
      ['-q', '-r', archive, 'ontology', 'domains', 'graph', 'mappings', 'rules'],
      { cwd: resolve('verification/fixtures/skill-2.0'), stdio: 'ignore' },
    );
    const uploaded = await page.request.post('/runtime/v1/candidates', {
      headers: { Authorization: `Bearer ${device.token}` },
      multipart: {
        requestId: crypto.randomUUID(),
        bindings: JSON.stringify([
          { sourceId: source.id, revision: 0, repository: 'fixture-core', commit: 'a'.repeat(40) },
        ]),
        archive: {
          name: 'knowledge.zip',
          mimeType: 'application/zip',
          buffer: readFileSync(archive),
        },
      },
    });
    expect(uploaded.status()).toBe(201);
    const candidate = parsePlatform('Candidate', await uploaded.json());
    await page.goto(`/systems?system=${system.id}&section=knowledge`);
    await page.getByRole('button', { name: 'fixture / refund', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`candidate=${candidate.id}`));
    await expect(page.getByRole('region', { name: '候选版本', exact: true })).toBeVisible();
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await capture(page, `system-candidate-${width}`);
    }
    await expect(page.getByRole('button', { name: '返回列表', exact: true })).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole('region', { name: '候选版本', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '审核记录', exact: true }).click();
    await expect(page.locator('.review-scope-filter .ant-select')).toContainText('全部可读');
    const session = parsePlatform(
      'Session',
      await (await page.request.get('/api/v1/auth/session')).json(),
    );
    await create(page, '/api/v1/reviews', {
      candidateId: candidate.id,
      reviewerId: session.id,
      requestId: crypto.randomUUID(),
    });
    await page.goto(`/reviews?candidateId=${candidate.id}`);
    await expect(page.getByRole('combobox', { name: '审核分类', exact: true })).toBeVisible();
    await expect(page.locator('.review-scope-filter .ant-select')).toContainText('待我审核');
    await expect(page.locator('[data-row-key]')).toHaveCount(1);
    await expect(
      page.locator('[data-row-key]').getByRole('button', { name: '查看', exact: true }),
    ).toBeVisible();
    for (const dark of [false, true]) {
      if (dark) await page.getByRole('button', { name: '切换深色', exact: true }).click();
      for (const width of [380, 900, 1440]) {
        await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
        await capture(page, `review-${dark ? 'dark' : 'light'}-${width}`);
      }
    }
    await page.getByRole('button', { name: '切换浅色', exact: true }).click();
    const scope = page.locator('.review-scope-filter .ant-select');
    await scope.click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: '我提交的' })
      .click();
    await expect(page.locator('[data-row-key]')).toHaveCount(1);
    await scope.click();
    await page
      .locator('.ant-select-dropdown:visible .ant-select-item-option')
      .filter({ hasText: '审核记录' })
      .click();
    await expect(page.locator('[data-row-key]')).toHaveCount(0);
    await page.goto(`/analyses?systemId=${system.id}`);
    await page.getByRole('combobox', { name: '任务状态', exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    await page.getByText('失败', { exact: true }).click();
    await page.getByRole('button', { name: '搜索', exact: true }).click();
    await expect(page.locator('[data-row-key]')).toHaveCount(0);
    expect((await page.request.get('/api/v1/analyses?state=NOT_A_STATE')).status()).toBe(400);
    await page.getByRole('button', { name: '检查记录', exact: true }).click();
    await expect(page).toHaveURL(/\/tasks$/);
    await expect(page.getByRole('tab', { name: '检查记录', exact: true })).toHaveCount(0);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});

/** 二级菜单按真实动作分别显示；仅预检角色仍有入口，页面说明支持键盘，刷新与历史保持独立路径。 */
test('二级导航：页面独立、用途提示与仅预检权限入口', async ({ page, browser }) => {
  await login(page);
  const navigation = page.getByRole('navigation', { name: '主导航' });
  const resources = navigation.locator('.ant-menu-submenu-title').filter({ hasText: '资源管理' });
  if ((await resources.getAttribute('aria-expanded')) === 'false') await resources.click();
  const entry = navigation.getByRole('link', { name: '系统管理', exact: true });
  await entry.click();
  await expect(page).toHaveURL(/\/systems$/);
  await expect(entry).toHaveAttribute('aria-current', 'page');
  await expect(navigation.getByRole('link', { name: '代码与资料', exact: true })).toHaveCount(0);
  await page.goto('/sources');
  await page.reload();
  await expect(page).toHaveURL(/\/sources$/);
  await page.getByRole('button', { name: '查看页面用途', exact: true }).focus();
  await expect(page.getByRole('tooltip')).toContainText('这里不上传源码或资料正文');
  await page.keyboard.press('Escape');
  const assignments = await memberAssignments(page);
  const role = parsePlatform(
    'Role',
    await create(page, '/api/v1/roles', { name: '仅预检导航角色', permissions: ['task.read'] }),
  );
  await create(page, '/api/v1/members', {
    username: 'precheck-navigation',
    displayName: '仅预检导航成员',
    password: 'Test-Only-Password-2026',
    departmentId: assignments.departmentId,
    roleIds: [role.id],
  });
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:15173' });
  const member = await context.newPage();
  try {
    await member.goto('/');
    await member.getByLabel('登录名', { exact: true }).fill('precheck-navigation');
    await member.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
    await submitLogin(member);
    await expect(member).toHaveURL(/\/no-access$/);
    await member.goto('/tasks');
    const menu = member.getByRole('navigation', { name: '主导航' });
    const link = menu.locator('a[href="/tasks"]');
    await expect(link).toHaveCount(0);
    await expect(
      menu.locator('a[href="/analyses"], a[href="/sources"], a[href="/candidates"]'),
    ).toHaveCount(0);
    await expect(member.getByLabel('搜索预检任务', { exact: true })).toBeVisible();
    expect((await member.request.get('/api/v1/analyses')).status()).toBe(403);
    expect((await member.request.get('/api/v1/candidates')).status()).toBe(403);
  } finally {
    await context.close();
  }
});
