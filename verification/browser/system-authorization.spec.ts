/** 系统级成员、部门授权和五秒自动关闭通知的界面验收；业务隔离由Java集成测试补充。 */
import { expect, test } from '@playwright/test';

for (const width of [380, 900, 1440]) {
  test(`系统授权双页签及通知 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 960 });
    const system = { id: 'product', name: '商品中心', description: '商品管理' };
    const writes: string[] = [];
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/v1/systems/product' && route.request().method() === 'PUT') {
        Object.assign(system, route.request().postDataJSON());
        return route.fulfill({ json: system });
      }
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
            permissions: [
              ...(width === 1440 ? ['catalog.update', 'knowledge.grant'] : []),
              'catalog.read',
              'catalog.grant',
              'source.read',
              'department.read',
            ],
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
      if (
        path === '/api/v1/knowledge/system/product' ||
        path === '/api/v1/knowledge/product-knowledge'
      )
        return route.fulfill({
          json: {
            systemId: 'product',
            id: 'product-knowledge',
            name: '商品中心',
            activeReleaseId: '',
            revision: 0,
          },
        });
      if (path === '/api/v1/knowledge/subjects')
        return route.fulfill({ json: [{ id: 'member', name: '操作员' }] });
      if (path === '/api/v1/systems')
        return route.fulfill({
          json: [system],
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
    await expect(page.getByText('商品管理', { exact: true })).toBeVisible();
    const edit = page.getByRole('button', { name: /^编\s*辑$/ });
    if (width === 1440) {
      await edit.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('系统名称')).toHaveValue('商品中心');
      await dialog.getByLabel('描述').fill('商品管理更新');
      await dialog.getByRole('button', { name: /^保\s*存$/ }).click();
      await expect(page.getByText('商品管理更新', { exact: true })).toBeVisible();
    } else await expect(edit).toHaveCount(0);
    await page.getByRole('button', { name: '商品中心系统授权', exact: true }).click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('tab', { name: '成员授权' })).toBeVisible();
    await expect(drawer.getByRole('tab', { name: '知识与证据授权' })).toHaveCount(
      width === 1440 ? 1 : 0,
    );
    await drawer.getByRole('combobox', { name: '选择授权成员' }).click();
    await page.getByTitle('操作员 (operator)', { exact: true }).click();
    await drawer.getByRole('button', { name: '授权', exact: true }).click();
    const notice = page.locator('.ant-notification-topRight .ant-notification-notice-error');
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
      await expect.poll(() => typeof finishWrite).toBe('function');
      finishWrite?.();
      await expect(page.getByText('部门系统授权已保存', { exact: true })).toBeVisible();
      await expect(drawer.getByRole('tab', { name: '成员授权' })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await drawer.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(drawer).toBeHidden();
      await expect(page.getByText('部门系统授权已保存', { exact: true })).toBeVisible();
      await page.locator('.ant-notification-notice-success .ant-notification-notice-close').click();
      await page.getByRole('button', { name: '商品中心系统授权', exact: true }).click();
      await drawer.getByRole('tab', { name: '部门授权' }).click();
      await expect(drawer.getByRole('combobox', { name: '选择授权部门' })).toBeVisible();
      await expect(page.locator('.ant-spin-spinning')).toHaveCount(0);
      await drawer.getByRole('tab', { name: '知识与证据授权' }).click();
      await expect(drawer.getByRole('combobox', { name: '知识授权能力' })).toBeVisible();
      await drawer.getByRole('combobox', { name: '知识授权对象' }).click();
      await page.locator('.ant-select-item-option').filter({ hasText: '操作员' }).click();
      let finishKnowledge: (() => void) | undefined;
      await page.route('**/api/v1/knowledge/product-knowledge/grants', async (route) => {
        if (route.request().method() !== 'PUT') return route.fallback();
        expect(route.request().postDataJSON()).toEqual({
          subjectKind: 'MEMBER',
          subjectId: 'member',
          capability: 'KNOWLEDGE',
          includeChildren: false,
          allow: true,
          revision: 0,
        });
        await new Promise<void>((resolve) => {
          finishKnowledge = resolve;
        });
        await route.fulfill({ status: 204 });
      });
      await drawer.getByRole('button', { name: '添加授权', exact: true }).click();
      await expect(drawer.getByRole('button', { name: /添加授权/ })).toHaveClass(/ant-btn-loading/);
      await page.keyboard.press('Escape');
      await expect(drawer).toBeVisible();
      await expect(drawer.getByRole('tab', { name: '成员授权' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await expect.poll(() => typeof finishKnowledge).toBe('function');
      finishKnowledge?.();
      await expect(drawer.getByRole('tab', { name: '成员授权' })).not.toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await drawer.getByRole('tab', { name: '知识与证据授权' }).click();
      await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
      await expect(drawer.locator('.ant-spin-spinning')).toHaveCount(0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: `.local/system-authorization-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.reload();
    await expect(page.getByRole('button', { name: '商品中心系统授权', exact: true })).toBeVisible();
  });
}
