/** 企业组织与受控导航的浏览器验收；只用合成账号和当前隔离数据库，不读取模型或源码。 */
import { test, expect, type Page } from '../platform-test.js';
import { submitLogin } from '../platform-login.js';
import { parsePlatform } from '@c2k/contracts';
test.use({ actionTimeout: 10000 });
/** @param page 隔离页面 @returns 真实管理员登录，不输出会话秘密 */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
}
/** @param page 已登录页面 @param title 系统设置下的固定入口 @returns 展开原生Menu并进入目标 */
async function settings(page: Page, title: string): Promise<void> {
  const expand = page.getByRole('button', { name: '展开导航', exact: true });
  if (await expand.count()) await expand.click();
  const menu = page.getByRole('navigation', { name: '主导航' });
  const parent = menu.locator('.ant-menu-submenu-title').filter({ hasText: '系统设置' });
  if ((await parent.getAttribute('aria-expanded')) === 'false') await parent.click();
  await menu.getByRole('link', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
}
/** @param page 合成页面 @param name 截图标识 @returns 验证无页面水平溢出并保存截图 */
async function capture(page: Page, name: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.screenshot({
    path: `test-results/platform/${name}.png`,
    fullPage: true,
    animations: 'disabled',
  });
}
test('菜单隐藏与原路径兼容', async ({ page }) => {
  test.setTimeout(90000);
  await login(page);
  await settings(page, '菜单管理');
  await page.getByRole('combobox', { name: '菜单配置范围', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('全部注册项', { exact: true }).click();
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  const sourceRow = page.getByRole('row').filter({ hasText: '/sources' });
  await sourceRow.getByRole('button', { name: '配置', exact: true }).click();
  await page.getByRole('switch', { name: '菜单可见', exact: true }).click();
  await page.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '配置菜单' })).not.toBeVisible();
  await expect(sourceRow).toContainText('隐藏');
  await page.goto('/sources');
  await expect(page.getByRole('heading', { name: '来源管理', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '代码与资料', exact: true })).toHaveCount(0);
  expect((await page.request.get('/api/v1/sources')).status()).toBe(200);
  await settings(page, '菜单管理');
  await page.getByRole('combobox', { name: '菜单配置范围', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('全部注册项', { exact: true }).click();
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await sourceRow.getByRole('button', { name: '配置', exact: true }).click();
  await page.getByRole('switch', { name: '菜单可见', exact: true }).click();
  await page.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(sourceRow).toContainText('显示');
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await capture(page, `menus-${width}`);
  }
  const menu = page.getByRole('navigation', { name: '主导航' });
  const shellToggle = page
    .locator('.workspace-topbar')
    .getByRole('button', { name: /^(收起|展开)导航$/ });
  if ((await shellToggle.getAttribute('aria-label')) === '展开导航') await shellToggle.click();
  await expect(page.locator('.workspace')).not.toHaveClass(/workspace-collapsed/);
  await shellToggle.click();
  await expect(page.locator('.workspace')).toHaveClass(/workspace-collapsed/);
  await expect(menu.locator('.ant-menu-inline-collapsed')).toBeVisible();
  await expect(menu.getByRole('link', { name: '菜单管理', exact: true })).not.toBeVisible();
  await capture(page, 'shell-collapsed-1440');
  const session = parsePlatform(
    'Session',
    await (await page.request.get('/api/v1/auth/session')).json(),
  );
  expect(session.permissions).not.toContain('department.assign');
});
