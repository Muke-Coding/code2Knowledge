/** 企业列表布局验收；真实Java接口与隔离数据库验证跨页搜索、重置、错误恢复和三个窗口，不接触客户资料或模型。 */
import { test, expect, type Page } from '../platform-test.js';
import { parsePlatform } from '@c2k/contracts';
import { submitLogin } from '../platform-login.js';

/** @param page 隔离浏览器页面 @returns 真实表单登录完成，不注入会话或记录凭证 */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
}
/** @param page 已登录浏览器 @param path 同源业务API @param data 合成创建输入，不含客户内容 @returns 真实创建结果，不输出响应原文 */
async function create(page: Page, path: string, data: object): Promise<unknown> {
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  const response = await page.request.post(path, {
    headers: { [csrf.headerName]: csrf.token },
    data,
  });
  expect(response.status()).toBe(201);
  return response.json();
}
/** @param page 当前列表页 @param name 无秘密截图名称 @returns 检查无页面横向溢出并保存实际渲染，用于视觉核对 */
async function capture(page: Page, name: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.screenshot({
    path: `test-results/platform/enterprise-${name}.png`,
    animations: 'disabled',
    fullPage: true,
  });
}

test('企业列表：搜索位于数据区上方、按数据特征展示全部菜单及三窗口视觉', async ({ page }) => {
  test.setTimeout(120000);
  await login(page);
  for (let i = 0; i < 12; i++)
    await create(page, '/api/v1/systems', {
      name: `企业布局系统-${String(i).padStart(2, '0')}`,
      description:
        i === 0
          ? '供应链订单履约：采购、入库与结算的关联业务知识'
          : '用于验证真实表格、分页和搜索，不包含客户数据',
    });
  for (const [path, label] of [
    ['systems', '搜索仓库'],
    ['sources', '搜索仓库'],
    ['candidates', '搜索候选知识'],
    ['reviews', '搜索候选审核'],
    ['analyses', '搜索逆向任务'],
    ['tasks', '搜索预检任务'],
    ['devices', '搜索设备'],
    ['members', '搜索成员'],
    ['roles', '搜索角色'],
    ['departments', '搜索部门'],
    ['menus', '搜索菜单'],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/${path}`);
    const filters = page.getByRole('form', { name: '列表筛选' });
    await expect(filters).toBeVisible();
    await expect(page.getByLabel(label, { exact: true })).toBeVisible();
    await expect(
      page.locator('.data-surface .ant-table, .data-surface .ant-list').first(),
    ).toBeVisible();
    const searchBox = await filters.boundingBox(),
      dataBox = await page.locator('.data-surface').boundingBox();
    expect(searchBox!.y + searchBox!.height).toBeLessThanOrEqual(dataBox!.y);
    // 不恢复已移除的大标题；列表操作必须留在数据面板内，且保留原生控件与权限判断。
    await expect(
      page.locator('.data-surface .list-toolbar, .data-surface .settings-actions'),
    ).toHaveCount(1);
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await capture(page, `${path}-${width}`);
    }
  }
  await page.goto('/systems');
  await page.getByRole('button', { name: '管理系统', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: '系统目录', exact: true }).locator('[data-row-key]').first(),
  ).toBeVisible();
  await page
    .getByRole('dialog', { name: '系统目录', exact: true })
    .getByRole('button', { name: '关闭', exact: true })
    .click();
  await page.getByRole('button', { name: '切换深色', exact: true }).click();
  await expect(page.getByRole('button', { name: '切换浅色', exact: true })).toBeVisible();
  await capture(page, 'systems-dark-1440');
});

test('企业列表：全量搜索、Enter提交、重置回第一页及读取失败恢复', async ({ page }) => {
  test.setTimeout(90000);
  await login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (let i = 0; i < 22; i++)
    await create(page, '/api/v1/systems', {
      name: `全量搜索系统-${String(i).padStart(2, '0')}`,
      description: '独立分页搜索合成数据',
    });
  await page.goto('/systems');
  await page.getByRole('button', { name: '管理系统', exact: true }).click();
  const directory = page.getByRole('dialog', { name: '系统目录', exact: true });
  await expect(directory.locator('.ant-pagination-item-2')).toBeVisible();
  await directory.locator('.ant-pagination-item-2').click();
  await page.getByLabel('搜索系统', { exact: true }).fill('全量搜索系统-00');
  await page.getByLabel('搜索系统', { exact: true }).press('Enter');
  await expect(directory.locator('[data-row-key]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '全量搜索系统-00', exact: true })).toBeVisible();
  await directory.getByRole('button', { name: '重置', exact: true }).click();
  await expect(page.getByLabel('搜索系统', { exact: true })).toHaveValue('');
  await expect(directory.locator('.ant-pagination-item-1')).toHaveClass(
    /ant-pagination-item-active/,
  );
  await page.getByLabel('搜索系统', { exact: true }).fill('不存在的系统');
  await directory.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByText('暂无匹配系统', { exact: true })).toBeVisible();
  await directory.getByRole('button', { name: '重置', exact: true }).click();
  await page.route('**/api/v1/systems', (route) => route.abort());
  await page.getByRole('button', { name: '刷新系统', exact: true }).click();
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await expect(directory.getByRole('form', { name: '列表筛选' })).toBeVisible();
  await expect(page.getByRole('button', { name: '登记系统', exact: true })).toBeVisible();
  await expect(directory.locator('[data-row-key]')).toHaveCount(0);
  await page.unroute('**/api/v1/systems');
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(directory.locator('[data-row-key]').first()).toBeVisible();
  await directory.getByRole('button', { name: '关闭', exact: true }).click();
  await page.goto('/devices');
  await page.getByLabel('搜索设备', { exact: true }).fill('不存在设备');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByText('暂无匹配设备', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect(page.getByLabel('搜索设备', { exact: true })).toHaveValue('');
  await expect(page.locator('.list-toolbar')).toBeVisible();
});

test('企业任务：服务端筛选跨分页而非过滤当前页，空结果与重置准确', async ({ page }) => {
  test.setTimeout(90000);
  await login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const system = parsePlatform(
    'CatalogSystem',
    await create(page, '/api/v1/systems', { name: '检索跨页系统' }),
  );
  const source = parsePlatform(
    'Source',
    await create(page, '/api/v1/sources', {
      name: '检索跨页来源',
      kind: 'REPOSITORY',
      locator: 'https://example.invalid/list-fixture.git',
      branch: 'main',
      enabled: true,
      systemIds: [system.id],
    }),
  );
  const pairing = parsePlatform('Pairing', await create(page, '/api/v1/devices/pairings', {}));
  const response = await page.request.post('/runtime/v1/pair', {
    data: {
      code: pairing.code,
      name: '列表验收设备',
      os: 'fixture',
      arch: 'fixture',
      version: '1',
    },
  });
  expect(response.status()).toBe(201);
  const device = parsePlatform('DeviceCredential', await response.json());
  for (let i = 0; i < 22; i++)
    await create(page, '/api/v1/tasks', {
      name: `跨页任务-${String(i).padStart(2, '0')}`,
      sourceId: source.id,
      sourceRevision: source.revision,
      deviceId: device.id,
      requestId: crypto.randomUUID(),
    });
  await page.goto('/tasks');
  await expect(page.getByRole('button', { name: '跨页任务-00', exact: true })).toHaveCount(0);
  await page.getByLabel('搜索预检任务', { exact: true }).fill('跨页任务-00');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('button', { name: '跨页任务-00', exact: true })).toBeVisible();
  await expect(page.locator('[data-row-key]')).toHaveCount(1);
  await expect(page.getByText('共 1 个预检任务', { exact: true })).toBeVisible();
  await page.getByLabel('搜索预检任务', { exact: true }).fill('没有匹配');
  await page.getByLabel('搜索预检任务', { exact: true }).press('Enter');
  await expect(page.locator('[data-row-key]')).toHaveCount(0);
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect(page.locator('[data-row-key]')).toHaveCount(20);
  await capture(page, 'tasks-populated-1440');
});

/** 精简后的次要信息支持键盘读取，批量模板按需展开；保留所有必要表单名称。 */
test('次要说明键盘可读，来源模板按需展开', async ({ page }) => {
  await login(page);
  await page.goto('/roles');
  await page.getByRole('button', { name: '编辑', exact: true }).first().click();
  const info = page.getByRole('button', { name: '权限联动说明', exact: true });
  await expect(page.getByRole('button', { name: '保存角色', exact: true })).toBeEnabled();
  await info.focus();
  await expect(info).toBeFocused();
  await expect(page.getByRole('tooltip')).toContainText('勾选操作同步选择必要前置权限');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tooltip')).not.toBeVisible();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(info).toBeFocused();
  await page.goto('/sources');
  await page.getByRole('button', { name: '批量登记', exact: true }).click();
  await expect(page.locator('.knowledge-json')).not.toBeVisible();
  await page.getByRole('button', { name: /JSON 格式与示例/ }).click();
  await expect(page.locator('.knowledge-json')).toBeVisible();
  await capture(page, 'copy-source-template-1280');
  await page.getByRole('button', { name: '关闭', exact: true }).last().click();
  for (const path of ['workorders', 'knowledge', 'profile']) {
    await page.goto(`/${path}`);
    await expect(page.getByRole('main').locator('.page-loading')).toHaveCount(0);
    if (path === 'profile')
      await expect(page.getByLabel('显示名称', { exact: true })).toBeVisible();
    else
      await expect(
        page
          .getByRole('button', { name: path === 'knowledge' ? /新建知识集合/ : /新建工单/ })
          .first(),
      ).toBeVisible();
    await expect(page.getByRole('main').locator('.ant-spin-spinning')).toHaveCount(0);
    for (const width of [380, 900, 1440]) {
      await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
      await capture(page, `copy-${path}-${width}`);
    }
  }
});
