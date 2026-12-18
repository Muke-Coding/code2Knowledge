/** 登录页的表单隔离与提交协议，认证本身由 EnterpriseLoginIT 覆盖。 */
import { expect, test } from '@playwright/test';

test('本地与 LDAP 登录互不携带凭证，窄屏可提交', async ({ page }) => {
  const methods: string[] = [];
  await page.route('**/api/v1/auth/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/csrf'))
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (path.endsWith('/login'))
      methods.push(new URLSearchParams(route.request().postData() ?? '').get('method') ?? '');
    return route.fulfill({ status: 401, json: { code: 'LOGIN_FAILED', message: '登录失败' } });
  });
  await page.goto('/login');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  const password = page.getByLabel('密码', { exact: true });
  await password.fill('example');
  await page.getByText('LDAP 登录', { exact: true }).click();
  await expect(password).toHaveValue('');
  const uid = page.getByLabel('企业工号', { exact: true });
  await expect(uid).toHaveValue('');
  await uid.fill('abc');
  await password.fill('example');
  await password.press('Enter');
  await expect(page.getByText('请输入 3 至 32 位数字工号')).toBeVisible();
  await uid.fill('00123');
  await password.press('Enter');
  await expect.poll(() => methods).toEqual(['ldap']);
  await expect(password).toHaveValue('');
  await page.setViewportSize({ width: 375, height: 700 });
  await page.getByText('本地账号', { exact: true }).click();
  await expect(page.getByLabel('登录名', { exact: true })).toHaveValue('');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await password.fill('example');
  await password.press('Enter');
  await expect.poll(() => methods).toEqual(['ldap', 'local']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
