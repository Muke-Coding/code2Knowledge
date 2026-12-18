/** 平台模型配置界面回归；使用合成接口验证凭证只写、冲突恢复和失败保留，不代替真实模型连通验收。 */
import { test, expect, type Page } from '@playwright/test';
/** @param page 隔离浏览器 @param width 视口像素宽度 @returns 挂载生产模型设置组件及主题，无真实凭证 */
async function mount(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/diagnostics');
  await page.evaluate(async () => {
    const path = '/src/features/identity/ModelsPage.tsx';
    const source = await (await fetch(path)).text();
    const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
    if (!reactPath) throw new Error('缺少组件依赖');
    const React = (await import(reactPath)).default;
    const domPath = `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`;
    const ReactDOM = (await import(domPath)).default;
    const themePath = '/src/app/AppearanceProvider.tsx';
    const Theme = (await import(themePath)).default;
    const View = (await import(path)).default;
    const old = document.getElementById('root');
    if (old) old.hidden = true;
    const root = document.createElement('div');
    root.style.cssText = 'padding:16px;min-width:0';
    document.body.append(root);
    ReactDOM.createRoot(root).render(React.createElement(Theme, null, React.createElement(View)));
  });
}
for (const width of [380, 1440]) {
  test(`模型只写密钥、失败保留与冲突恢复 ${width}px`, async ({ page }) => {
    let revision = 1;
    let failure = true;
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/csrf'))
        return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'fixture' } });
      if (path.endsWith('/embedding-settings/models')) return route.fulfill({ json: [] });
      if (path.includes('/embedding-settings')) {
        if (route.request().method() === 'GET')
          return route.fulfill({
            json: {
              revision,
              enabled: true,
              provider: 'openai-compatible',
              endpoint: 'http://127.0.0.1:19090/v1/embeddings',
              model: 'fixture-model',
              dimensions: 384,
              authenticationRequired: false,
              externalAuthorized: false,
              sendDimensions: false,
              secretConfigured: true,
            },
          });
        if (failure)
          return route.fulfill({
            status: 503,
            json: { code: 'EMBEDDING_FAILED', message: '模型连接失败' },
          });
        return route.fulfill({
          status: 409,
          json: { code: 'SETTINGS_CHANGED', message: '模型配置已变化，请重新加载' },
        });
      }
      return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '测试隔离' } });
    });
    await mount(page, width);
    await expect(page.getByLabel('模型', { exact: true })).toHaveValue('fixture-model');
    await expect(page.getByLabel('API 密钥', { exact: true })).toHaveValue('');
    await page.getByLabel('API 密钥', { exact: true }).fill('fixture-only-secret');
    await page.getByRole('button', { name: '测试连接', exact: true }).click();
    await expect(page.getByText('模型连接失败', { exact: true })).toBeVisible();
    await expect(page.getByLabel('API 密钥', { exact: true })).toHaveValue('fixture-only-secret');
    failure = false;
    await page.getByRole('button', { name: /验证并保存$/ }).click();
    await expect(page.getByText('模型配置已变化，请重新加载', { exact: true })).toBeVisible();
    revision = 2;
    await page.getByRole('button', { name: '重新加载', exact: true }).click();
    await expect(page.getByLabel('API 密钥', { exact: true })).toHaveValue('');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `.local/models-settings-${width}.png`, fullPage: true });
  });
}

test('直接配置端点与外发授权，重测失败不保留已验证状态', async ({ page }) => {
  let failing = false;
  let saved: Record<string, unknown> | undefined;
  const settings = {
    revision: 1,
    enabled: true,
    provider: 'openai-compatible',
    endpoint: 'https://model.example.test/v1/embeddings',
    model: 'fixture-model',
    dimensions: 384,
    authenticationRequired: false,
    externalAuthorized: true,
    sendDimensions: false,
    secretConfigured: false,
  };
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/csrf'))
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'fixture' } });
    if (path.includes('/embedding-settings')) {
      if (route.request().method() === 'GET') return route.fulfill({ json: settings });
      saved = route.request().postDataJSON() as Record<string, unknown>;
      return failing
        ? route.fulfill({
            status: 503,
            json: { code: 'EMBEDDING_FAILED', message: '合成连接失败' },
          })
        : route.fulfill({ json: { ...settings, ...saved } });
    }
    return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '测试隔离' } });
  });
  await mount(page, 900);
  await page.getByRole('button', { name: '测试连接', exact: true }).click();
  await expect(page.getByText('连接已验证', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '测试连接', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  failing = true;
  await page.getByRole('button', { name: '测试连接', exact: true }).click();
  await expect(page.getByText('合成连接失败', { exact: true })).toBeVisible();
  await expect(page.getByText('连接已验证', { exact: true })).toHaveCount(0);
  failing = false;
  await expect(page.getByRole('combobox', { name: '接入方式', exact: true })).toHaveCount(0);
  await page.getByRole('checkbox', { name: '允许向外部模型服务发送业务知识文本' }).uncheck();
  await page.getByRole('button', { name: '验证并保存', exact: true }).click();
  await expect.poll(() => saved?.externalAuthorized).toBe(false);
  await expect(page.getByRole('switch', { name: '语义检索', exact: true })).toHaveCount(0);
  await expect.poll(() => saved?.enabled).toBe(true);
  await expect(page.getByText('连接已验证', { exact: true })).toBeVisible();
  await page.getByRole('checkbox', { name: '允许向外部模型服务发送业务知识文本' }).check();
  await expect(
    page.getByText('启用后，检索问题和发布知识文本将发送至配置的模型服务。', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('连接已验证', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '验证并保存', exact: true }).click();
  await expect.poll(() => saved?.externalAuthorized).toBe(true);
});

for (const width of [380, 900, 1440]) {
  test(`内置模型选择与其他模型隔离 ${width}px`, async ({ page }) => {
    const settings = {
      revision: 2,
      tested: true,
      source: 'builtin',
      builtinModelId: 'granite-embedding-97m-multilingual-r2',
      enabled: true,
      provider: 'local',
      endpoint: 'http://127.0.0.1:19090/v1/embeddings',
      model: 'granite-embedding-97m-multilingual-r2',
      dimensions: 384,
      authenticationRequired: false,
      externalAuthorized: false,
      sendDimensions: false,
      secretConfigured: false,
    };
    const writes: Record<string, unknown>[] = [];
    let failing = false;
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/csrf'))
        return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'fixture' } });
      if (path.endsWith('/embedding-settings/models'))
        return route.fulfill({
          json: [
            {
              id: 'granite-embedding-97m-multilingual-r2',
              name: 'Granite 多语言 · 轻量',
              dimensions: 384,
              installed: true,
              loaded: true,
              status: '已安装',
            },
            {
              id: 'bge-small-zh-v1.5',
              name: 'BGE Small · 中文',
              dimensions: 512,
              installed: false,
              loaded: false,
              status: '未安装',
            },
            {
              id: 'multilingual-e5-small',
              name: 'E5 Small · 多语言',
              dimensions: 384,
              installed: true,
              loaded: false,
              status: '已安装',
            },
          ],
        });
      if (path.includes('/embedding-settings')) {
        if (route.request().method() === 'GET') return route.fulfill({ json: settings });
        writes.push(route.request().postDataJSON() as Record<string, unknown>);
        if (failing)
          return route.fulfill({
            status: 503,
            json: { code: 'EMBEDDING_FAILED', message: '内置模型推理失败' },
          });
        return route.fulfill({
          json: {
            ...settings,
            revision: 3,
            builtinModelId: 'multilingual-e5-small',
            model: 'multilingual-e5-small',
            tested: true,
            testedDimensions: 384,
          },
        });
      }
      return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '测试隔离' } });
    });
    await page.addInitScript(
      (dark) => localStorage.setItem('c2k-appearance', dark ? 'dark' : 'light'),
      width === 900,
    );
    await mount(page, width);
    await expect(page.getByText('连接已验证', { exact: true })).toBeVisible();
    await expect(page.getByLabel('向量化模型', { exact: true })).toBeVisible();
    await expect(page.getByLabel('嵌入接口地址', { exact: true })).toHaveCount(0);
    await expect(page.getByLabel('API 密钥', { exact: true })).toHaveCount(0);
    await page.getByLabel('向量化模型', { exact: true }).press('ArrowDown');
    await expect(page.locator('.ant-select-item-option-disabled')).toContainText('BGE Small');
    await page.getByText('E5 Small · 多语言 · 384维 · 已安装', { exact: true }).click();
    await page.getByRole('button', { name: '测试连接', exact: true }).click();
    await expect(page.getByText('模型连接与返回维度验证通过', { exact: true })).toBeVisible();
    expect(writes[0]).toEqual({
      revision: 2,
      source: 'builtin',
      builtinModelId: 'multilingual-e5-small',
      enabled: true,
      externalAuthorized: false,
    });
    failing = true;
    await page.getByRole('button', { name: '验证并保存', exact: true }).click();
    await expect(page.getByText('内置模型推理失败', { exact: true })).toBeVisible();
    await expect(page.getByText('连接待验证', { exact: true })).toBeVisible();
    await page.getByText('其他模型', { exact: true }).click();
    await expect(page.getByLabel('嵌入接口地址', { exact: true })).toBeVisible();
    await expect(page.getByLabel('嵌入接口地址', { exact: true })).toHaveValue('');
    await expect(page.locator('#provider').locator('..').locator('..')).toContainText(
      'OpenAI 兼容接口',
    );
    await page.getByLabel('API 密钥', { exact: true }).fill('fixture-never-forwarded');
    await page.getByText('系统内置', { exact: true }).click();
    failing = false;
    await page.getByRole('button', { name: '验证并保存', exact: true }).click();
    await expect(
      page.getByText('模型设置已保存；已有知识请在知识库设置中重建向量索引', { exact: true }),
    ).toBeVisible();
    expect(writes[2]).not.toHaveProperty('secret');
    expect(writes[2]).not.toHaveProperty('endpoint');
    await page
      .locator('.ant-notification-notice-close')
      .evaluateAll((buttons) => buttons.forEach((button) => (button as HTMLElement).click()));
    await expect(page.locator('.ant-notification-notice')).toHaveCount(0);
    await page.screenshot({ path: `.local/builtin-models-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}
