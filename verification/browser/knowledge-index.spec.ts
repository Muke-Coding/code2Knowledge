/** 知识多包、独立索引与跨库阅读的浏览器回归；合成API仅验证生产界面交互，不代表真实模型质量。 */
import { expect, test, type Page } from '@playwright/test';

/** @param page 隔离浏览器 @param width 当前视口宽度 @param publish 是否有发布动作 @param global 是否从跨库列表进入 @param reader 是否直接进入目录阅读 @returns 挂载生产知识页面，保留主题、路由和原生AntD组件 */
async function mount(
  page: Page,
  width: number,
  publish = true,
  global = false,
  reader = false,
): Promise<void> {
  await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
  await page.goto(
    `/diagnostics${global ? '' : reader ? '?collection=fixture' : '?collection=fixture&entry=off-page'}`,
  );
  await page.evaluate(
    async ({ publish }) => {
      const path = '/src/features/knowledge/KnowledgePage.tsx';
      const source = await (await fetch(path)).text();
      const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
      const routerPath = source.match(/"([^"]*\/react-router-dom\.js\?[^"]*)"/)?.[1];
      if (!reactPath || !routerPath) throw new Error('缺少页面依赖');
      const React = (await import(reactPath)).default;
      const domPath = `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`;
      const ReactDOM = (await import(domPath)).default;
      const { BrowserRouter } = await import(routerPath);
      const View = (await import(path)).default;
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
          React.createElement(
            BrowserRouter,
            null,
            React.createElement(View, {
              session: {
                permissions: publish ? ['knowledge.read', 'knowledge.publish'] : ['knowledge.read'],
              },
            }),
          ),
        ),
      );
    },
    { publish },
  );
}

/** 隔离界面测试观察到的重建次数，不连接真实模型。 */
interface RebuildCalls {
  /** 已向合成索引接口发送的POST次数，用于验证不会重复发布或重复重建。 */
  rebuilds: number;
}
/** @param page 隔离浏览器 @returns 安装合成知识及索引响应；仅记录重建请求计数用于断言 */
async function fixture(page: Page): Promise<RebuildCalls> {
  const calls = { rebuilds: 0 };
  let polls = 0;
  const collection = { id: 'fixture', name: '供应链知识', activeReleaseId: 'release', revision: 1 };
  const row = {
    releaseId: 'release',
    entryKey: 'off-page',
    knowledgeId: 'RULE:one',
    kind: 'rules',
    title: '跨库精确正文',
    assetPath: 'domains/rules.yaml',
    body: JSON.stringify({ item: { desc: '退款必须核对原支付记录' } }),
    packageId: 'package-a',
    originReleaseId: 'origin-a',
    collectionId: 'fixture',
    collectionName: '供应链知识',
  };
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/csrf'))
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (path.endsWith('/retrieval'))
      return route.fulfill({ json: { semanticConfigured: true, message: '隔离测试配置' } });
    if (path.endsWith('/packages'))
      return route.fulfill({
        json: [
          { id: 'package-a', name: '交易中心', originReleaseId: 'origin-a' },
          { id: 'package-b', name: '支付中心', originReleaseId: 'origin-b' },
        ],
      });
    if (path.endsWith('/index')) {
      if (route.request().method() === 'POST') {
        calls.rebuilds++;
        polls = 0;
      }
      const ready = calls.rebuilds > 0 && polls++ > 0;
      return route.fulfill({
        json: {
          state: calls.rebuilds ? (ready ? 'READY' : 'BUILDING') : 'FAILED',
          ready,
          configured: true,
          message: calls.rebuilds
            ? ready
              ? '完整向量索引已就绪'
              : '正在构建'
            : '模型服务不可用；关键词仍可用',
        },
      });
    }
    if (path.endsWith('/related')) return route.fulfill({ json: [] });
    if (path.endsWith('/item')) return route.fulfill({ json: row });
    if (path === '/api/v1/knowledge/search') return route.fulfill({ json: [row] });
    if (path.endsWith('/search')) return route.fulfill({ json: [] });
    if (path.endsWith('/releases')) return route.fulfill({ json: [] });
    if (path === '/api/v1/knowledge/fixture') return route.fulfill({ json: collection });
    if (path === '/api/v1/knowledge')
      return route.fulfill({ json: { items: [collection], page: 1, total: 1 } });
    return route.fulfill({
      status: 401,
      json: { code: 'UNAUTHENTICATED', message: '未登录的合成接口' },
    });
  });
  return calls;
}

for (const width of [380, 900, 1440]) {
  test(`单条阅读、包目录和独立重建 ${width}px`, async ({ page }) => {
    const calls = await fixture(page);
    await mount(page, width);
    await expect(page.getByRole('heading', { name: '跨库精确正文' })).toBeVisible();
    await expect(page.locator('.knowledge-document')).toContainText('退款必须核对原支付记录');
    await page.getByRole('button', { name: '知识库设置', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '知识库设置', exact: true })).toContainText(
      '交易中心',
    );
    await expect(page.getByRole('dialog', { name: '知识库设置', exact: true })).toContainText(
      '支付中心',
    );
    await page.getByRole('tab', { name: '检索索引', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '知识库设置', exact: true })).toContainText(
      '构建失败',
    );
    await page.getByRole('button', { name: /^(重建向量索引|重试构建)$/ }).click();
    await expect(page.getByRole('dialog', { name: '知识库设置', exact: true })).toContainText(
      '完整向量索引已就绪',
      { timeout: 10000 },
    );
    expect(calls.rebuilds).toBe(1);
    await page.screenshot({ path: `.local/knowledge-index-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test('跨库命中不在局部首屏时仍可阅读，普通读者不显示重建', async ({ page }) => {
  await fixture(page);
  await mount(page, 1440, false, true);
  await page.getByRole('combobox', { name: '查找内容', exact: true }).press('ArrowDown');
  await page.locator('.ant-select-item-option').filter({ hasText: '跨库知识' }).click();
  await page.getByRole('button', { name: '阅读', exact: true }).click();
  await expect(page.getByRole('heading', { name: '跨库精确正文' })).toBeVisible();
  await page.reload();
  await mount(page, 1440, false);
  await expect(page.getByRole('heading', { name: '跨库精确正文' })).toBeVisible();
  await page.getByRole('button', { name: '知识库设置', exact: true }).click();
  await page.getByRole('tab', { name: '检索索引', exact: true }).click();
  await expect(page.getByRole('button', { name: /^(重建向量索引|重试构建)$/ })).toHaveCount(0);
  await page
    .getByRole('dialog', { name: '知识库设置', exact: true })
    .getByRole('button', { name: /^(Close|关闭)$/ })
    .click();
  await page.getByRole('button', { name: '知识库设置', exact: true }).click();
  await expect(page.getByRole('tab', { name: '阅读授权', exact: true })).toHaveCount(0);
});

for (const width of [380, 900, 1440]) {
  test(`已发布目录阅读、文件切换、刷新与错误清理 ${width}px`, async ({ page }) => {
    await fixture(page);
    let fail = false;
    await page.route('**/api/v1/knowledge/fixture/files', (route) =>
      route.fulfill({
        json: [
          {
            releaseId: 'release',
            packageId: 'package-a',
            packageName: '交易中心',
            path: 'domains/overview.md',
          },
          {
            releaseId: 'release',
            packageId: 'package-a',
            packageName: '交易中心',
            path: 'domains/rules.yaml',
          },
        ],
      }),
    );
    await page.route('**/api/v1/knowledge/fixture/file?*', (route) => {
      if (fail)
        return route.fulfill({
          status: 404,
          json: { code: 'NOT_FOUND', message: '知识权限已撤销' },
        });
      const path = new URL(route.request().url()).searchParams.get('path')!;
      return route.fulfill({
        json: {
          releaseId: 'release',
          packageId: 'package-a',
          path,
          content: path.endsWith('.md')
            ? '# 交易概览\n订单完成后支持退款。'
            : '{"rules":[{"id":"RULE:refund","name":"退款规则"}]}',
        },
      });
    });
    await mount(page, width, false, false, true);
    await expect(page.locator('.knowledge-asset-document')).toContainText('订单完成后支持退款');
    if (width === 380) await page.getByRole('button', { name: '打开知识目录' }).click();
    await page
      .locator(width === 380 ? '.ant-drawer-body' : '.knowledge-file-tree')
      .getByRole('treeitem', { name: /rules.yaml/ })
      .click();
    await expect(page.locator('.knowledge-asset-document')).toContainText('退款规则');
    await expect(page).toHaveURL(/file=domains%2Frules.yaml/);
    await page.screenshot({ path: `.local/knowledge-directory-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    fail = true;
    await page.getByRole('button', { name: '刷新知识', exact: true }).click();
    await expect(page.locator('.published-reader')).toContainText('知识权限已撤销');
    await expect(page.locator('.knowledge-asset-document')).not.toContainText('退款规则');
  });
}
