/** 登录页的表单隔离与提交协议，认证本身由 EnterpriseLoginIT 覆盖。 */
import { expect, test } from '@playwright/test';

test('本地与 LDAP 登录互不携带凭证，窄屏可提交', async ({ page }) => {
  const methods: string[] = [];
  await page.route('**/api/v1/auth/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/methods')) return route.fulfill({ json: { local: true, ldap: true } });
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
    await page.route('**/api/v1/auth/methods', (route) =>
      route.fulfill({ json: { local: true, ldap: false } }),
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

/** 仅开启一种认证时不展示无效入口，提交方式由公开配置固定。 */
for (const method of ['local', 'ldap'] as const) {
  test(`仅启用 ${method} 时入口和提交一致`, async ({ page }) => {
    const posted: string[] = [];
    await page.route('**/api/v1/auth/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/methods'))
        return route.fulfill({ json: { local: method === 'local', ldap: method === 'ldap' } });
      if (path.endsWith('/csrf'))
        return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
      if (path.endsWith('/login'))
        posted.push(new URLSearchParams(route.request().postData() ?? '').get('method') ?? '');
      return route.fulfill({ status: 401, json: { code: 'LOGIN_FAILED', message: '登录失败' } });
    });
    await page.setViewportSize({ width: 380, height: 700 });
    await page.goto('/login');
    const username = page.getByLabel(method === 'ldap' ? '企业工号' : '登录名', { exact: true });
    await expect(username).toBeEnabled();
    await expect(page.getByRole('radiogroup', { name: '登录方式' })).toHaveCount(0);
    await username.fill(method === 'ldap' ? '00123' : 'admin');
    await page.getByLabel('密码', { exact: true }).fill('example');
    await page.screenshot({ path: `.local/login-only-${method}.png`, fullPage: true });
    await page.getByRole('button', { name: '登录', exact: true }).click();
    await expect.poll(() => posted).toEqual([method]);
  });
}

/** 配置失败或全关闭都不能猜测登录方式，重试成功才恢复可提交表单。 */
for (const invalid of [false, true]) {
  test(`登录配置${invalid ? '非法' : '读取失败'}时阻断并支持重试`, async ({ page }) => {
    let failed = true;
    await page.route('**/api/v1/auth/session', (route) =>
      route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED', message: '请登录' } }),
    );
    await page.route('**/api/v1/auth/methods', (route) => {
      if (!failed) return route.fulfill({ json: { local: false, ldap: true } });
      return invalid
        ? route.fulfill({ json: { local: false, ldap: false } })
        : route.fulfill({
            status: 503,
            json: { code: 'UNAVAILABLE', message: '登录配置暂不可用' },
          });
    });
    await page.goto('/login');
    await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeDisabled();
    await expect(page.getByLabel('密码', { exact: true })).toBeDisabled();
    failed = false;
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await expect(page.getByLabel('企业工号', { exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled();
  });
}
