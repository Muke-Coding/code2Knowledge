/** 成果只读预览的隔离浏览器验收；使用合成正文，不提交真实候选或审核。 */
import { expect, test, type Page } from '@playwright/test';

/** @param page 同源测试页面 @param path 包内文件路径 @param content 合成UTF8正文 @returns 挂载真实阅读器并记录受控包内导航 */
async function mount(page: Page, path: string, content: string): Promise<void> {
  await page.goto('/diagnostics');
  await page.evaluate(
    async ({ path, content }) => {
      const source = await (
        await fetch('/src/features/knowledge/KnowledgeAssetPreview.tsx')
      ).text();
      const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
      if (!reactPath) throw new Error('缺少React入口');
      const React = (await import(reactPath)).default;
      const domPath = `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`;
      const ReactDOM = (await import(domPath)).default;
      const previewPath = '/src/features/knowledge/KnowledgeAssetPreview.tsx';
      const Preview = (await import(previewPath)).default;
      const themePath = '/src/app/AppearanceProvider.tsx';
      const Theme = (await import(themePath)).default;
      const old = document.getElementById('root');
      if (old) old.hidden = true;
      const root = document.createElement('div');
      root.style.cssText = 'padding:16px;min-width:0';
      document.body.append(root);
      ReactDOM.createRoot(root).render(
        React.createElement(
          Theme,
          null,
          React.createElement(Preview, {
            path,
            content,
            paths: ['domains/overview.md', 'domains/details.md'],
            fragment: '',
            onOpen: (target: string, anchor: string) => {
              root.dataset.navigation = `${target}#${anchor}`;
            },
          }),
        ),
      );
      root.dataset.testReader = 'true';
    },
    { path, content },
  );
  await expect(page.getByLabel('文件正文', { exact: true })).toBeVisible();
}

test('阅读隐藏元数据、保留源文件并拒绝HTML和图片请求', async ({ page }) => {
  let fetched = false;
  await page.route('https://untrusted.invalid/**', (route) => {
    fetched = true;
    return route.abort();
  });
  await mount(
    page,
    'domains/overview.md',
    '---\nprivate_metadata: hidden\n---\n# 业务总览\n\n| 名称 | 说明 |\n| --- | --- |\n| 订单 | 创建 |\n\n<script>alert(1)</script>\n![远程图片](https://untrusted.invalid/image.png)\n[详情](details.md#业务)',
  );
  await expect(page.getByRole('heading', { name: '业务总览' })).toBeVisible();
  await expect(page.locator('.knowledge-markdown')).not.toContainText('private_metadata');
  await expect(page.locator('.knowledge-markdown table')).toBeVisible();
  await expect(page.locator('.knowledge-markdown img, .knowledge-markdown script')).toHaveCount(0);
  await page.getByRole('link', { name: '详情' }).click();
  await expect(page.locator('[data-test-reader]')).toHaveAttribute(
    'data-navigation',
    'domains/details.md#业务',
  );
  await page.getByText('源文件', { exact: true }).click();
  await expect(page.getByLabel('文件源内容')).toContainText('private_metadata: hidden');
  expect(fetched).toBe(false);
});

test('映射以表格阅读并可展开完整条目', async ({ page }) => {
  await mount(
    page,
    'mappings/code-map.yaml',
    'capability_mappings:\n  - capability_id: CAP-001\n    graph_nodes: [NODE-001]\n    note: 保留细节',
  );
  await expect(page.getByRole('cell', { name: 'CAP-001', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /展开|Expand/ }).click();
  await expect(page.locator('.knowledge-mapping-preview')).toContainText('保留细节');
});

test('错误结构降级为源文件且窄窗口不水平溢出', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 620 });
  await mount(page, 'mappings/code-map.yaml', 'capability_mappings: [broken');
  await expect(page.getByText('无法解析结构，已显示原文件')).toBeVisible();
  await expect(page.getByLabel('文件源内容')).toContainText('[broken');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

/** 验证真实目录阅读器使用轻量授权复核，失权后移除已加载正文。 */
test('URL恢复所选文件，权限撤销清空已读正文', async ({ page }) => {
  let denied = false;
  let bodies = 0;
  await page.route('**/api/v1/candidates/reader-fixture/**', (route) => {
    const url = new URL(route.request().url());
    if (denied)
      return route.fulfill({
        status: 403,
        json: { code: 'FORBIDDEN', message: '当前来源授权已撤销' },
      });
    if (url.pathname.endsWith('/content')) {
      bodies++;
      const path = url.searchParams.get('path') ?? '';
      return route.fulfill({
        json: { path, sha256: 'b'.repeat(64), content: '# 合成授权正文\n\n' + path },
      });
    }
    return route.fulfill({
      status: 403,
      json: { code: 'FORBIDDEN', message: '当前来源授权已撤销' },
    });
  });
  await page.goto('/diagnostics?assetOwner=reader-fixture&asset=domains/details.md');
  await page.evaluate(async () => {
    const path = '/src/features/reviews/CandidateAssets.tsx';
    const source = await (await fetch(path)).text();
    const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
    if (!reactPath) throw new Error('缺少React入口');
    const React = (await import(reactPath)).default;
    const domPath = `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`;
    const ReactDOM = (await import(domPath)).default;
    const routerSource = await (await fetch('/src/features/workorders/WorkordersPage.tsx')).text();
    const routerPath = routerSource.match(/"([^"]*\/react-router-dom\.js\?[^"]*)"/)?.[1];
    if (!routerPath) throw new Error('缺少路由入口');
    const { BrowserRouter } = await import(routerPath);
    const Assets = (await import(path)).default;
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
          React.createElement(Assets, {
            id: 'reader-fixture',
            report: { assets: [{ path: 'domains/overview.md' }, { path: 'domains/details.md' }] },
          }),
        ),
      ),
    );
  });
  await expect(page.locator('.knowledge-markdown')).toContainText('domains/details.md');
  await expect(page.getByRole('tree')).toBeVisible();
  expect(bodies).toBe(1);
  denied = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('alert')).toContainText('当前来源授权已撤销');
  await expect(page.locator('.knowledge-markdown')).toHaveCount(0);
  expect(bodies).toBe(1);
});
