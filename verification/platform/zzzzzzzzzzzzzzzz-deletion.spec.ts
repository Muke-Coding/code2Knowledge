/** 授权删除真实界面验收；合成草稿与来源经过真实Java接口，验证确认、取消、刷新、引用保护和窄窗口。 */
import { test, expect, type Page } from '../platform-test.js';
import { memberAssignments } from '../member-fixture.js';
import { parsePlatform, permissionPrerequisites } from '@c2k/contracts';
import { submitLogin } from '../platform-login.js';
/** @param page 当前浏览器 @param path 同源对象地址 @param data 合成输入 @param method 写入动作 @returns 真实接口响应，不输出身份凭证 */
async function write(page: Page, path: string, data: object, method = 'POST') {
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  return page.request.fetch(path, { method, headers: { [csrf.headerName]: csrf.token }, data });
}
test('草稿删除二次确认、取消保留、成功刷新与三尺寸布局', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  const id = crypto.randomUUID(),
    name = '删除验收草稿';
  expect(
    (
      await write(page, '/api/v1/workorders/' + id, { revision: 0, definition: { name } }, 'PUT')
    ).status(),
  ).toBe(200);
  await page.goto('/workorders');
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.locator('.delete-confirm')).toContainText('确认删除？');
  await expect(page.locator('.delete-confirm .delete-confirm-name')).toHaveText(name);
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: '删除', exact: true })).toBeFocused();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await row.getByRole('button', { name: '删除', exact: true }).click();
    await expect(page.locator('.delete-confirm')).toContainText('确认删除？');
    await expect(page.locator('.delete-confirm .delete-confirm-name')).toHaveText(name);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await expect(page.locator('.ant-popconfirm')).toHaveCSS('opacity', '1');
    await expect(page.locator('.ant-popconfirm')).toHaveCSS('transform', 'none');
    await page.screenshot({
      path: `test-results/platform/delete-confirm-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('button', { name: '取消', exact: true }).click();
  }
  await page.evaluate(() => localStorage.setItem('c2k-appearance', 'dark'));
  await page.reload();
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.locator('.ant-popconfirm')).toHaveCSS('opacity', '1');
  await expect(page.locator('.ant-popconfirm')).toHaveCSS('transform', 'none');
  await page.screenshot({
    path: 'test-results/platform/delete-confirm-dark.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.locator('.ant-popconfirm').getByRole('button', { name: '删除', exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
  expect((await page.request.get('/api/v1/workorders/' + id)).status()).toBe(404);
});

test('删除动作显式授予、撤销立即生效且不依赖前端隐藏', async ({ page, browser }) => {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  const base = permissionPrerequisites(['analysis.create', 'analysis.read']),
    role = parsePlatform(
      'Role',
      await (
        await write(page, '/api/v1/roles', { name: '删除独立授权角色', permissions: base })
      ).json(),
    );
  const username = 'delete-ui-' + crypto.randomUUID().slice(0, 8),
    assignments = await memberAssignments(page);
  expect(
    (
      await write(page, '/api/v1/members', {
        username,
        displayName: '删除授权测试成员',
        password: 'Test-Only-Password-2026',
        ...assignments,
        roleIds: [role.id],
      })
    ).status(),
  ).toBe(201);
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:15173' }),
    member = await context.newPage();
  try {
    await member.goto('http://127.0.0.1:15173/');
    await member.getByLabel('登录名', { exact: true }).fill(username);
    await member.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
    await submitLogin(member);
    const id = crypto.randomUUID(),
      name = '权限删除草稿';
    expect(
      (
        await write(
          member,
          '/api/v1/workorders/' + id,
          { revision: 0, definition: { name } },
          'PUT',
        )
      ).status(),
    ).toBe(200);
    await member.goto('/workorders');
    const row = member.getByRole('row').filter({ hasText: name });
    await expect(row).toBeVisible();
    await expect(row.getByRole('button', { name: '删除', exact: true })).toHaveCount(0);
    expect(
      (await write(member, '/api/v1/workorders/' + id + '?revision=0', {}, 'DELETE')).status(),
    ).toBe(403);
    expect(
      (
        await write(
          page,
          '/api/v1/roles/' + role.id,
          {
            name: role.name,
            permissions: permissionPrerequisites([
              'analysis.create',
              'analysis.read',
              'workorder.delete',
            ]),
            revision: 0,
          },
          'PUT',
        )
      ).status(),
    ).toBe(200);
    await member.reload();
    await expect(row.getByRole('button', { name: '删除', exact: true })).toBeVisible();
    expect(
      (
        await write(
          page,
          '/api/v1/roles/' + role.id,
          { name: role.name, permissions: base, revision: 1 },
          'PUT',
        )
      ).status(),
    ).toBe(200);
    await row.getByRole('button', { name: '删除', exact: true }).click();
    const denied = member.waitForResponse(
      (response) =>
        response.request().method() === 'DELETE' &&
        response.url().includes('/api/v1/workorders/' + id),
    );
    await member
      .locator('.ant-popconfirm')
      .getByRole('button', { name: '删除', exact: true })
      .click();
    expect((await denied).status()).toBe(403);
    await expect(row).toBeVisible();
    expect((await member.request.get('/api/v1/workorders/' + id)).status()).toBe(200);
    await member.reload();
    await expect(row.getByRole('button', { name: '删除', exact: true })).toHaveCount(0);
  } finally {
    await context.close();
  }
});
