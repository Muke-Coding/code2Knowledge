/** 发布表单操作语义验收；全部API使用合成数据，不创建真实集合或发布真实成果。 */
import { expect, test, type Page } from '@playwright/test';

/** @param page 独立浏览器页面 @returns 挂载生产发布组件，保留真实主题、路由及焦点管理 */
async function mount(page: Page): Promise<void> {
  await page.goto('/diagnostics');
  await page.evaluate(async () => {
    const path = '/src/features/knowledge/PublishKnowledge.tsx';
    const source = await (await fetch(path)).text();
    const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
    const routerPath = source.match(/"([^"]*\/react-router-dom\.js\?[^"]*)"/)?.[1];
    if (!reactPath || !routerPath) throw new Error('缺少同源依赖');
    const React = (await import(reactPath)).default;
    const domPath = `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`;
    const ReactDOM = (await import(domPath)).default;
    const { BrowserRouter } = await import(routerPath);
    const Publish = (await import(path)).default;
    const themePath = '/src/app/AppearanceProvider.tsx';
    const Theme = (await import(themePath)).default;
    const old = document.getElementById('root');
    if (old) old.hidden = true;
    const root = document.createElement('div');
    document.body.append(root);
    ReactDOM.createRoot(root).render(
      React.createElement(
        Theme,
        null,
        React.createElement(
          BrowserRouter,
          null,
          React.createElement(Publish, { reviewId: 'review-fixture' }),
        ),
      ),
    );
  });
  await page.getByRole('button', { name: '发布到知识库', exact: true }).click();
}

for (const width of [380, 900, 1440]) {
  test(`发布固定所属系统且失权保留目标 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let creates = 0;
    let publishes = 0;
    const existing = {
      systemId: 'product',
      id: 'existing',
      name: '商品中心',
      activeReleaseId: '',
      revision: 0,
    };
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/packages')) return route.fulfill({ json: [] });
      if (url.pathname === '/api/v1/auth/csrf')
        return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
      if (url.pathname === '/api/v1/knowledge' && route.request().method() === 'POST') {
        creates++;
        return route.fulfill({
          status: 403,
          json: { code: 'FORBIDDEN', message: '禁止任务侧创建集合' },
        });
      }
      if (url.pathname.endsWith('/releases')) {
        publishes++;
        return route.fulfill({
          status: 403,
          json: { code: 'FORBIDDEN', message: '发布权限已撤销' },
        });
      }
      if (url.pathname === '/api/v1/knowledge/review/review-fixture/target')
        return route.fulfill({ json: existing });
      if (url.pathname === '/api/v1/knowledge/existing') return route.fulfill({ json: existing });
      if (url.pathname === '/api/v1/knowledge')
        return route.fulfill({ json: { items: [existing], page: 1, total: 1 } });
      return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '合成测试' } });
    });
    await mount(page);
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('button', { name: '新建知识集合', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('textbox', { name: '所属系统', exact: true })).toHaveValue(
      '商品中心',
    );
    await expect(dialog.getByRole('textbox', { name: '所属系统', exact: true })).toBeDisabled();
    await expect(dialog.getByRole('combobox', { name: '目标知识集合', exact: true })).toHaveCount(
      0,
    );
    await expect(dialog.getByRole('button', { name: '构建并发布', exact: true })).toBeEnabled();
    await dialog.getByRole('button', { name: '构建并发布', exact: true }).click();
    await expect(page.locator('.ant-notification-topRight').getByRole('alert')).toContainText(
      '发布权限已撤销',
    );
    await expect(dialog.getByRole('textbox', { name: '所属系统', exact: true })).toHaveValue(
      '商品中心',
    );
    expect(creates).toBe(0);
    expect(publishes).toBe(1);
    await page.screenshot({ path: `.local/publication-select-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

/** 后台构建失败时显示安全原因，并保留明确的重试入口。 */
test('展示后台构建的具体失败原因', async ({ page }) => {
  const existing = {
    systemId: 'product',
    id: 'existing',
    name: '商品中心',
    activeReleaseId: '',
    revision: 0,
  };
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/packages')) return route.fulfill({ json: [] });
    if (url.pathname === '/api/v1/auth/csrf')
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (url.pathname.endsWith('/releases'))
      return route.fulfill({
        json: {
          id: 'failed',
          collectionId: 'existing',
          candidateId: 'candidate',
          reviewId: 'review-fixture',
          digest: 'a'.repeat(64),
          state: 'FAILED',
          message: '[ENTRY_CONFLICT] mappings/example.yaml#entry_points[2]：入口关联冲突',
          createdAt: '2026-12-01T00:00:00Z',
        },
      });
    if (url.pathname === '/api/v1/knowledge/review/review-fixture/target')
      return route.fulfill({ json: existing });
    if (url.pathname === '/api/v1/knowledge/existing') return route.fulfill({ json: existing });
    if (url.pathname === '/api/v1/knowledge')
      return route.fulfill({ json: { items: [existing], page: 1, total: 1 } });
    return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '合成测试' } });
  });
  await mount(page);
  await expect(page.getByRole('textbox', { name: '所属系统', exact: true })).toHaveValue(
    '商品中心',
  );
  await page.getByRole('button', { name: '构建并发布', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('[ENTRY_CONFLICT]');
  await expect(page.getByRole('alert')).toContainText('mappings/example.yaml#entry_points[2]');
  await expect(page.getByRole('button', { name: '重新发布', exact: true })).toBeVisible();
  await page.screenshot({ path: '.local/publication-failure-reason.png', fullPage: true });
});

/** 一次状态查询网络失败后继续获取最终结果，避免发布界面永久停留在构建中。 */
test('发布状态查询失败后自动恢复', async ({ page }) => {
  const existing = {
    systemId: 'product',
    id: 'existing',
    name: '商品中心',
    activeReleaseId: '',
    revision: 0,
  };
  const release = {
    id: 'release',
    collectionId: 'existing',
    candidateId: 'candidate',
    reviewId: 'review-fixture',
    digest: 'a'.repeat(64),
    state: 'QUEUED',
    message: '',
    createdAt: '2026-12-01T00:00:00Z',
  };
  let reads = 0;
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/packages')) return route.fulfill({ json: [] });
    if (url.pathname === '/api/v1/auth/csrf')
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (url.pathname.endsWith('/releases')) {
      if (route.request().method() === 'POST') return route.fulfill({ json: release });
      reads++;
      return reads === 1
        ? route.abort('failed')
        : route.fulfill({ json: [{ ...release, state: 'READY' }] });
    }
    if (url.pathname === '/api/v1/knowledge/review/review-fixture/target')
      return route.fulfill({ json: existing });
    if (url.pathname === '/api/v1/knowledge/existing') return route.fulfill({ json: existing });
    if (url.pathname === '/api/v1/knowledge')
      return route.fulfill({ json: { items: [existing], page: 1, total: 1 } });
    return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '合成测试' } });
  });
  await mount(page);
  await expect(page.getByRole('textbox', { name: '所属系统', exact: true })).toHaveValue(
    '商品中心',
  );
  await page.getByRole('button', { name: '构建并发布', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: '已构建' })).toBeVisible({
    timeout: 12000,
  });
  expect(reads).toBe(2);
});

/** 历史成果只在显式确认系统后锁定目标，确认失败保留输入且禁止发布。 */
test('历史成果显式确认系统后固定发布目标', async ({ page }) => {
  let assigned = false;
  let attempts = 0;
  let releases = 0;
  const target = {
    systemId: 'product',
    id: 'existing',
    name: '商品中心',
    activeReleaseId: '',
    revision: 0,
  };
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/csrf')
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (path === '/api/v1/systems')
      return route.fulfill({ json: [{ id: 'product', name: '商品中心', description: '' }] });
    if (path.endsWith('/target')) {
      if (route.request().method() === 'PUT') {
        expect(route.request().postDataJSON()).toEqual({ systemId: 'product' });
        attempts++;
        if (attempts === 1)
          return route.fulfill({
            status: 404,
            json: { code: 'NOT_FOUND', message: '仓库不属于该系统' },
          });
        assigned = true;
      }
      return assigned
        ? route.fulfill({ json: target })
        : route.fulfill({
            status: 409,
            json: { code: 'SYSTEM_REQUIRED', message: '请确认历史成果所属系统' },
          });
    }
    if (path.endsWith('/packages')) return route.fulfill({ json: [] });
    if (path.endsWith('/releases')) releases++;
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '合成测试' } });
  });
  await mount(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: '构建并发布', exact: true })).toBeDisabled();
  await dialog.getByRole('combobox', { name: '历史成果所属系统', exact: true }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: '商品中心' }).click();
  await dialog.getByRole('button', { name: '确认归属', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('仓库不属于该系统');
  await expect(dialog.getByRole('button', { name: '构建并发布', exact: true })).toBeDisabled();
  await expect(
    dialog.getByRole('combobox', { name: '历史成果所属系统', exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: '确认归属', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: '所属系统', exact: true })).toHaveValue(
    '商品中心',
  );
  await expect(dialog.getByRole('combobox', { name: '历史成果所属系统', exact: true })).toHaveCount(
    0,
  );
  await expect(dialog.getByRole('button', { name: '构建并发布', exact: true })).toBeEnabled();
  expect(attempts).toBe(2);
  expect(releases).toBe(0);
  await page.screenshot({ path: '.local/publication-system-confirmed.png', fullPage: true });
});
