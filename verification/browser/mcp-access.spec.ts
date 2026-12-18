/** MCP接入治理界面验收；合成接口验证删除确认、权限和窄屏，凭证失效另由真实数据库测试覆盖。 */
import { expect, test, type Page } from '@playwright/test';

/** 删除接口调用统计，仅用于验证取消不提交及确认只提交一次。 */
interface DeleteCalls {
  /** 本测试实际发出的删除请求数，单位次。 */
  deleted: number;
}

/** @param page 隔离浏览器 @param width 视口像素宽 @param canDelete 是否授予独立删除动作 @returns 删除请求计数；不触碰真实接入 */
async function mount(page: Page, width: number, canDelete: boolean): Promise<DeleteCalls> {
  const calls = { deleted: 0 };
  let removed = false;
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'fixture' } }),
  );
  await page.route('**/api/v1/mcp-endpoints**', async (route) => {
    if (route.request().method() === 'DELETE') {
      calls.deleted++;
      removed = true;
      await route.fulfill({ status: 204 });
      return;
    }
    await route.fulfill({
      json: removed
        ? []
        : [
            {
              id: 'fixture',
              name: '企业知识接入',
              collectionIds: ['collection'],
              tools: ['search_knowledge'],
              enabled: true,
              revision: 0,
              expiresAt: '2027-01-01T00:00:00Z',
            },
          ],
    });
  });
  await page.setViewportSize({ width, height: width === 380 ? 620 : 945 });
  await page.goto('/diagnostics');
  await page.evaluate(async (allowed) => {
    const path = '/src/features/knowledge/McpAccess.tsx';
    const source = await (await fetch(path)).text();
    const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
    if (!reactPath) throw new Error('缺少React依赖');
    const React = (await import(reactPath)).default;
    const ReactDOM = (
      await import(
        `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`
      )
    ).default;
    const View = (await import(path)).default;
    const themePath = '/src/app/AppearanceProvider.tsx';
    const Theme = (await import(themePath)).default;
    const root = document.createElement('div');
    document.body.append(root);
    ReactDOM.createRoot(root).render(
      React.createElement(
        Theme,
        null,
        React.createElement(View, { canDelete: allowed, onClose: () => undefined }),
      ),
    );
  }, canDelete);
  await expect(page.getByRole('cell', { name: '企业知识接入', exact: true })).toBeVisible();
  return calls;
}

for (const width of [1440, 900, 380]) {
  test(`MCP抽屉${width}宽删除确认与取消`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const calls = await mount(page, width, true);
    await page.getByRole('table').getByRole('button', { name: '删除', exact: true }).click();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    expect(calls.deleted).toBe(0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.screenshot({ path: `.local/mcp-access-${width}.png`, fullPage: true });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    await page.getByRole('table').getByRole('button', { name: '删除', exact: true }).click();
    await page.getByRole('tooltip').getByRole('button', { name: '删除', exact: true }).click();
    await expect(page.getByRole('cell', { name: '企业知识接入', exact: true })).toHaveCount(0);
    expect(calls.deleted).toBe(1);
    expect(errors).toEqual([]);
  });
}

test('接入管理动作不隐含删除权限', async ({ page }) => {
  await mount(page, 1440, false);
  await expect(page.getByRole('button', { name: '删除', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '撤销', exact: true })).toBeVisible();
});

for (const width of [380, 1440]) {
  test(`一次复制完整MCP配置 ${width}px`, async ({ page, context }) => {
    await mount(page, width, true);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.route('**/api/v1/auth/csrf', (route) =>
      route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'fixture' } }),
    );
    await page.route('**/api/v1/mcp-endpoints/fixture/rotate?*', (route) =>
      route.fulfill({ json: { id: 'fixture', token: 'fixture-only-credential', revision: 1 } }),
    );
    await page.getByRole('button', { name: '轮换', exact: true }).click();
    await page.getByRole('tooltip').getByRole('button', { name: '确定', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '保存接入凭证', exact: true });
    await expect(dialog).toBeVisible();
    await dialog.locator('.ant-typography-copy').click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(JSON.parse(copied)).toEqual({
      mcpServers: {
        code2knowledge: {
          url: new URL('/mcp', page.url()).href,
          headers: { Authorization: 'Bearer fixture-only-credential' },
        },
      },
    });
    expect(await dialog.getByLabel('MCP接入配置').inputValue()).toBe(copied);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `.local/mcp-credential-${width}.png`, fullPage: true });
    await dialog.getByRole('button', { name: '我已保存', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByLabel('MCP接入配置')).toHaveCount(0);
  });
}
