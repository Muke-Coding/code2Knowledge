/** 发布知识导出界面验收；下载使用合成ZIP响应，真实投影与证据隔离另由数据库集成测试验证。 */
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/** @param page 隔离浏览器 @param width 视口像素宽 @param release 当前发布版本，空串未发布 @returns 挂载真实导出组件，不读取业务正文 */
async function mount(page: Page, width: number, release = 'release'): Promise<void> {
  await page.setViewportSize({ width, height: 620 });
  await page.goto('/diagnostics');
  await page.evaluate(async (releaseId) => {
    const path = '/src/features/knowledge/KnowledgeExport.tsx';
    const source = await (await fetch(path)).text();
    const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
    if (!reactPath) throw new Error('缺少React入口');
    const React = (await import(reactPath)).default;
    const ReactDOM = (
      await import(
        `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`
      )
    ).default;
    const View = (await import(path)).default;
    const themePath = '/src/app/AppearanceProvider.tsx';
    const Theme = (await import(themePath)).default;
    const noticePath = '/src/shared/ui/OperationNotice.tsx';
    const Notice = (await import(noticePath)).OperationNoticeProvider;
    const root = document.createElement('div');
    root.style.cssText = 'padding:16px;';
    const old = document.getElementById('root');
    if (old) old.hidden = true;
    document.body.append(root);
    ReactDOM.createRoot(root).render(
      React.createElement(
        Theme,
        null,
        React.createElement(
          Notice,
          null,
          React.createElement(View, { collectionId: 'collection', releaseId }),
        ),
      ),
    );
  }, release);
  await expect(page.getByRole('button', { name: '导出下载' })).toBeVisible();
}

for (const width of [380, 900, 1440]) {
  test(`知识导出${width}宽单次下载及文件名`, async ({ page }) => {
    const archive = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');
    let calls = 0;
    await page.route('**/api/v1/knowledge/collection/export?release=release', async (route) => {
      calls++;
      await route.fulfill({ contentType: 'application/zip', body: archive });
    });
    await mount(page, width);
    await page.getByRole('button', { name: '导出下载' }).focus();
    const downloading = page.waitForEvent('download');
    await page.keyboard.press('Enter');
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('knowledge-collection-release.zip');
    expect(await readFile((await download.path())!)).toEqual(archive);
    expect(calls).toBe(1);
    await expect(page.getByRole('button', { name: '导出下载' })).toBeEnabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test('未发布禁用，版本变化通知后可重试', async ({ page }) => {
  await mount(page, 900, '');
  await expect(page.getByRole('button', { name: '导出下载' })).toBeDisabled();
  await page.route('**/api/v1/knowledge/collection/export?release=release', (route) =>
    route.fulfill({ status: 409, json: { message: '变化' } }),
  );
  await mount(page, 900);
  await page.getByRole('button', { name: '导出下载' }).click();
  await expect(page.getByText('发布版本已变化，请刷新后重新导出')).toBeVisible();
  await expect(page.getByRole('button', { name: '导出下载' })).toBeEnabled();
});

test('失权拒绝下载并触发权限刷新', async ({ page }) => {
  await page.route('**/api/v1/knowledge/collection/export?release=release', (route) =>
    route.fulfill({ status: 403, json: {} }),
  );
  await mount(page, 380);
  await page.evaluate(() =>
    window.addEventListener(
      'c2k-permissions-changed',
      () => (document.body.dataset.permissionChanged = 'true'),
    ),
  );
  await page.getByRole('button', { name: '导出下载' }).click();
  await expect(page.getByText('知识导出失败，请稍后重试')).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-permission-changed', 'true');
});
