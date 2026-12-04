/** 系统级成员、部门授权和五秒自动关闭通知的界面验收；业务隔离由Java集成测试补充。 */
import { expect, test } from '@playwright/test';

for (const width of [380, 900, 1440]) {
  test(`系统授权双页签及通知 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 960 });
    const writes: string[] = [];
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (route.request().method() !== 'GET') {
        writes.push(path);
        return route.fulfill({
          status: 403,
          json: { code: 'FORBIDDEN', message: '合成权限已撤销' },
        });
      }
      if (path === '/api/v1/auth/csrf')
        return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-token' } });
      if (path === '/api/v1/auth/session')
        return route.fulfill({
          json: {
            id: 'admin',
            username: 'admin',
            displayName: '管理员',
            tenantName: '测试企业',
            role: 'ADMIN',
            permissions: ['catalog.read', 'catalog.grant', 'source.read', 'department.read'],
            navigation: [
              {
                path: '/systems',
                title: '系统管理',
                group: 'resources',
                groupTitle: '资源管理',
                groupOrder: 0,
                permission: 'catalog.read',
                visible: true,
              },
            ],
          },
        });
      if (path === '/api/v1/systems')
        return route.fulfill({
          json: [{ id: 'product', name: '商品中心', description: '商品管理' }],
        });
      if (path === '/api/v1/systems/product')
        return route.fulfill({
          json: { id: 'product', name: '商品中心', description: '商品管理' },
        });
      if (path === '/api/v1/members')
        return route.fulfill({
          json: [
            {
              id: 'member',
              username: 'operator',
              displayName: '操作员',
              role: 'MEMBER',
              enabled: true,
            },
          ],
        });
      if (path === '/api/v1/departments')
        return route.fulfill({
          json: [
            { id: 'dept', parentId: '', name: '供应链', enabled: true, revision: 0, sortOrder: 0 },
          ],
        });
      return route.fulfill({ json: [] });
    });
    await page.goto('/systems');
    await page.getByRole('button', { name: '商品中心系统授权', exact: true }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('tab', { name: '成员授权' })).toBeVisible();
    await drawer.getByRole('combobox', { name: '选择授权成员' }).click();
    await page.getByTitle('操作员 (operator)', { exact: true }).click();
    await drawer.getByRole('button', { name: '授权', exact: true }).click();
    const notice = page.locator('.ant-notification-topRight .ant-notification-notice');
    await expect(notice).toContainText('合成权限已撤销');
    await page.waitForTimeout(1000);
    await expect(notice).toBeVisible();
    await expect(notice).toHaveCount(0, { timeout: 6500 });
    expect(writes).toEqual(['/api/v1/systems/product/grants']);
    await drawer.getByRole('tab', { name: '部门授权' }).click();
    await expect(drawer.getByRole('combobox', { name: '选择授权部门' })).toBeVisible();
    await expect(drawer.getByText('包含下级部门', { exact: true })).toBeVisible();
    await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
    // 关闭后的反馈在普通页面重绘与页签切换时不应重新出现。
    await expect(notice).toHaveCount(0);
    if (width === 1440) {
      let finishWrite: (() => void) | undefined;
      await page.route('**/api/v1/department-grants/SYSTEM/product/true', async (route) => {
        await new Promise<void>((resolve) => {
          finishWrite = resolve;
        });
        await route.fulfill({ status: 204 });
      });
      await drawer.getByRole('combobox', { name: '选择授权部门' }).click();
      await page.getByText('供应链', { exact: true }).click();
      await drawer.getByRole('button', { name: '保存部门授权', exact: true }).click();
      await expect(drawer.getByRole('button', { name: /保存部门授权/ })).toHaveClass(
        /ant-btn-loading/,
      );
      await page.keyboard.press('Escape');
      await expect(drawer).toBeVisible();
      await expect(drawer.getByRole('tab', { name: '成员授权' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      finishWrite?.();
      await expect(notice).toContainText('部门系统授权已保存');
      await expect(drawer.getByRole('tab', { name: '成员授权' })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toBeHidden();
      await expect(notice).toContainText('部门系统授权已保存');
      await notice.locator('.ant-notification-notice-close').click();
      await page.getByRole('button', { name: '商品中心系统授权', exact: true }).click();
      await drawer.getByRole('tab', { name: '部门授权' }).click();
      await expect(drawer.getByRole('combobox', { name: '选择授权部门' })).toBeVisible();
      await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `.local/system-authorization-${width}.png`, fullPage: true });
    await page.reload();
    await expect(page.getByRole('button', { name: '商品中心系统授权', exact: true })).toBeVisible();
  });
}
