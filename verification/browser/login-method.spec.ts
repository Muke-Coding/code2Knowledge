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

for (const dark of [false, true]) {
  test(`自动填充背景与登录表面一致 ${dark ? '深色' : '浅色'}`, async ({ page }) => {
    await page.addInitScript(
      (value) => localStorage.setItem('c2k-appearance', value),
      dark ? 'dark' : 'light',
    );
    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: '请登录' } }),
    );
    await page.goto('/login');
    await page.getByLabel('登录名', { exact: true }).fill('test-user');
    await page.getByLabel('密码', { exact: true }).fill('test-password');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    for (const selector of [
      'input[autocomplete="username"]',
      'input[autocomplete="current-password"]',
    ]) {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['autofill'] });
      const colors = await page.locator(selector).evaluate((element) => {
        const style = getComputedStyle(element);
        const wrapper = getComputedStyle(element.closest('.ant-input-affix-wrapper')!);
        return {
          shadow: style.boxShadow,
          surface: wrapper.backgroundColor,
          text: style.webkitTextFillColor,
          caret: style.caretColor,
        };
      });
      expect(colors.shadow).toContain(colors.surface);
      expect(colors.text).toBe(colors.caret);
    }
    await page.screenshot({
      path: `.local/login-autofill-${dark ? 'dark' : 'light'}.png`,
      fullPage: true,
    });
  });
}
