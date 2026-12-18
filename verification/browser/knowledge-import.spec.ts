/** 知识导入和浏览器导航的组件验收；API为合成数据，真实鉴权及ZIP校验由CandidateIT独立验证。 */
import { expect, test, type Page } from '@playwright/test';
/** 无客户信息的Skill契约来源摘要，完整结构仍经生产响应解析器验证。 */
const report = {
  version: '1',
  digest: 'a'.repeat(64),
  mode: 'IMPORTED',
  skillVersion: '1.0.2',
  contractVersion: '2.0',
  assets: [
    {
      path: 'domains/capabilities.yaml',
      bytes: 100,
      sha256: 'b'.repeat(64),
      meta: {
        sources: [
          {
            kind: 'code',
            repository: 'fixture-core',
            commit: 'a'.repeat(40),
            worktree_status: 'clean',
          },
        ],
      },
    },
  ],
};
/** 合成已授权来源；未启用或失去分析资格的来源不能在下拉框中选择。 */
const source = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '合成仓库',
  kind: 'REPOSITORY',
  locator: 'https://example.invalid/repo.git',
  branch: 'main',
  enabled: true,
  revision: 3,
  canAnalyze: true,
};
/** @param page 已打开的导入窗口 @returns 显式选定所属系统后才允许查询仓库和提交导入 */
async function chooseSystem(page: Page): Promise<void> {
  await page.getByRole('combobox', { name: '所属系统', exact: true }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: '合成系统' }).click();
}

/** @param page 独立浏览器页面 @param permissions 当前合成权限动作 @param initial 当前知识URL，默认外层列表 @param published 是否提供已发布包，默认未发布 @returns 以实际路由和主题挂载知识页，不依赖本机用户 */
async function mount(
  page: Page,
  permissions = ['candidate.import', 'source.analyze', 'knowledge.mcp.manage', 'knowledge.publish'],
  initial = '/knowledge',
  published = false,
): Promise<void> {
  const release = published ? 'release-test' : '';
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/systems')
      return route.fulfill({ json: [{ id: 'product', name: '合成系统', description: '' }] });
    if (path === '/api/v1/knowledge/system/product')
      return route.fulfill({
        json: {
          systemId: 'product',
          id: 'collection-test',
          name: '合成系统',
          activeReleaseId: release,
          revision: 0,
        },
      });
    if (path === '/api/v1/knowledge/collection-test/gitlab/scan')
      return route.fulfill({
        json: { commit: 'e'.repeat(40), revision: 1, directories: ['knowledge'], nextPage: 0 },
      });
    if (path === '/api/v1/knowledge/collection-test/gitlab/check')
      return route.fulfill({ json: { status: 'CONNECTED', commit: 'e'.repeat(40), revision: 1 } });
    if (path === '/api/v1/knowledge/collection-test/gitlab/inspect')
      return route.fulfill({ json: { commit: 'e'.repeat(40), revision: 1, report } });
    if (path === '/api/v1/knowledge/collection-test/gitlab/imports') {
      const input = route.request().postDataJSON();
      expect(input.commit).toBe('e'.repeat(40));
      expect(input.revision).toBe(1);
      expect(input.bindings[0].sourceId).toBe(source.id);
      return route.fulfill({
        json: {
          id: source.id,
          digest: 'a'.repeat(64),
          archiveBytes: 120,
          createdAt: '2026-12-14T00:00:00Z',
          mode: 'IMPORTED',
        },
      });
    }
    if (path === '/api/v1/knowledge/collection-test/gitlab')
      return route.fulfill({
        json: {
          profileId: 'enterprise',
          projectId: '7',
          branch: 'main',
          directory: 'knowledge',
          revision: 1,
          profiles: [{ id: 'enterprise', name: '企业GitLab', writeEnabled: true }],
        },
      });
    if (path === '/api/v1/knowledge/collection-test/gitlab/history')
      return route.fulfill({ json: [] });
    if (path === '/api/v1/knowledge/collection-test/packages')
      return route.fulfill({
        json: published
          ? [
              {
                id: '11111111-1111-4111-8111-111111111111',
                name: '合成退款包',
                originReleaseId: release,
              },
            ]
          : [],
      });
    if (path === '/api/v1/auth/session')
      return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '合成测试' } });
    if (path === '/api/v1/auth/csrf')
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (path === '/api/v1/knowledge')
      return route.fulfill({
        json: {
          items: [
            { id: 'collection-test', name: '合成知识库', activeReleaseId: release, revision: 0 },
          ],
          page: 1,
          total: 1,
        },
      });
    if (path === '/api/v1/knowledge/collection-test')
      return route.fulfill({
        json: { id: 'collection-test', name: '合成知识库', activeReleaseId: release, revision: 0 },
      });
    if (path === '/api/v1/knowledge/collection-test/releases') return route.fulfill({ json: [] });
    if (path === '/api/v1/sources') {
      expect(new URL(route.request().url()).searchParams.get('systemId')).toBe('product');
      return route.fulfill({ json: { items: [source], page: 1, total: 1 } });
    }
    if (path === '/api/v1/candidates/import/inspect') return route.fulfill({ json: report });
    if (path === '/api/v1/candidates/import') {
      expect(route.request().postData()).toContain('name="systemId"');
      expect(route.request().postData()).toContain('product');
      return route.fulfill({
        status: 201,
        json: {
          id: source.id,
          digest: 'a'.repeat(64),
          archiveBytes: 120,
          createdAt: '2026-12-01T00:00:00Z',
          mode: 'IMPORTED',
        },
      });
    }
    return route.fulfill({
      status: 404,
      json: { code: 'NOT_FOUND', message: '合成测试未提供该资源' },
    });
  });
  await page.goto('/diagnostics');
  await page.evaluate(
    async ({ permissions, initial }) => {
      const path = '/src/features/knowledge/KnowledgePage.tsx';
      const code = await (await fetch(path)).text();
      const reactPath = code.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
      const routerPath = code.match(/"([^"]*\/react-router-dom\.js\?[^"]*)"/)?.[1];
      if (!reactPath || !routerPath) throw new Error('Vite组件依赖不可用');
      const React = (await import(reactPath)).default;
      const domPath = `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`;
      const ReactDOM = (await import(domPath)).default;
      const { BrowserRouter } = await import(routerPath);
      const appearancePath = '/src/app/AppearanceProvider.tsx';
      const AppearanceProvider = (await import(appearancePath)).default;
      const KnowledgePage = (await import(path)).default;
      document.getElementById('root')?.remove();
      history.replaceState(null, '', initial);
      const root = document.createElement('main');
      root.style.cssText = 'padding:16px;min-width:0';
      document.body.append(root);
      ReactDOM.createRoot(root).render(
        React.createElement(
          AppearanceProvider,
          null,
          React.createElement(
            BrowserRouter,
            null,
            React.createElement(KnowledgePage, { session: { id: sourceId(), permissions } }),
          ),
        ),
      );
      /** @returns 无需身份校验的合成组件主体标识，不传输真实会话 */
      function sourceId(): string {
        return '11111111-1111-4111-8111-111111111111';
      }
    },
    { permissions, initial },
  );
  await expect(page.getByRole('button', { name: '刷新知识', exact: true })).toBeVisible();
}

// 原生路由历史负责详情退出，MCP仅在外层出现；权限变化不能通过隐藏菜单以外方式泄露动作。
test('知识库详情不重复MCP入口，浏览器返回恢复列表', async ({ page }) => {
  await mount(page);
  await expect(page.getByRole('button', { name: 'MCP 接入', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: '打开', exact: true }).click();
  await expect(page).toHaveURL(/collection=collection-test/);
  await expect(page.getByRole('button', { name: 'MCP 接入', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /返回/ })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('button', { name: '导入知识库', exact: true })).toBeVisible();
});

// 无导入权限时，即使可读知识集合，也不展示写入入口。
test('缺少导入动作不展示导入入口', async ({ page }) => {
  await mount(page, ['knowledge.read']);
  await expect(page.getByRole('button', { name: '导入知识库', exact: true })).toHaveCount(0);
});

for (const width of [380, 900, 1440]) {
  // 上传、关联与提交覆盖三个实际窗口；不将mock成功当服务端授权证明。
  test(`Skill导入关联来源与${width}px布局`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 945 });
    await mount(page);
    await page.getByRole('button', { name: '导入知识库', exact: true }).click();
    await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeDisabled();
    await chooseSystem(page);
    await page.locator('input[type=file]').setInputFiles({
      name: 'skill-knowledge.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('synthetic ZIP transport; backend tests use real ZIP'),
    });
    await expect(page.getByText('fixture-core', { exact: true })).toBeVisible();
    const select = page.getByRole('combobox', { name: '关联来源 fixture-core' });
    await select.click();
    await expect(page.getByRole('option', { name: '合成仓库', exact: true })).toBeAttached();
    await page.locator('.ant-select-item-option').filter({ hasText: '合成仓库' }).click();
    await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeEnabled();
    await page.locator('.ant-modal-title').click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `test-results/knowledge-import-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: '导入候选', exact: true }).click();
    await expect(page.getByText('导入成功，待提交审核', { exact: true })).toBeVisible();
  });
}

// 混合来源分页的第一页不含资料时，仍提供可触发的下一页入口。
test('资料来源不在第一页仍可选择，导入失败保留映射重试', async ({ page }) => {
  await mount(page);
  await page.route('**/api/v1/candidates/import/inspect', (route) =>
    route.fulfill({
      json: {
        ...report,
        assets: [
          {
            ...report.assets[0],
            meta: {
              sources: [
                {
                  kind: 'document',
                  document_id: 'specification',
                  sha256: 'b'.repeat(64),
                  path: 'requirements.md',
                },
              ],
            },
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/sources?**', (route) =>
    route.fulfill({
      json: {
        items:
          new URL(route.request().url()).searchParams.get('page') === '1'
            ? [source]
            : [
                {
                  ...source,
                  id: '22222222-2222-4222-8222-222222222222',
                  name: '合成资料',
                  kind: 'DOCUMENT',
                  branch: '',
                  locator: '',
                },
              ],
        page: 1,
        total: 21,
      },
    }),
  );
  await page.getByRole('button', { name: '导入知识库', exact: true }).click();
  await chooseSystem(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'skill.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('synthetic'),
  });
  const select = page.getByRole('combobox', { name: '关联来源 specification' });
  await select.click();
  await page.getByRole('button', { name: '加载更多来源', exact: true }).click();
  await expect(page.getByRole('option', { name: '合成资料', exact: true })).toBeAttached();
  await page.locator('.ant-select-item-option').filter({ hasText: '合成资料' }).click();
  await page.locator('.ant-modal-title').click();
  await page.route('**/api/v1/candidates/import', (route) =>
    route.fulfill({
      status: 422,
      json: { code: 'BUNDLE_INVALID', message: '知识包不符合契约，请重新导出' },
    }),
  );
  await page.getByRole('button', { name: '导入候选', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('知识包不符合契约，请重新导出');
  await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeEnabled();
  await expect(
    page.getByRole('dialog').locator('.ant-select-selection-item').filter({ hasText: '合成资料' }),
  ).toHaveCount(1);
});

// 文件格式本地拒绝应提供可操作原因，不发起ZIP解析请求。
test('错误扩展名显示明确错误且可更换文件', async ({ page }) => {
  await mount(page);
  await page.getByRole('button', { name: '导入知识库', exact: true }).click();
  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'skill.txt', mimeType: 'text/plain', buffer: Buffer.from('invalid') });
  await expect(page.getByRole('alert')).toContainText('请选择不超过 8 MiB 的知识库 ZIP');
  await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeDisabled();
});

// 深链接重建搜索页，旧证据响应不能覆盖当前条目；不调用真实知识正文。
test('知识条目链接保留搜索上下文，后退忽略迟到证据', async ({ page }) => {
  await mount(page, ['knowledge.evidence.read']);
  const entries = ['A', 'B'].map((key) => ({
    releaseId: 'release-test',
    entryKey: key,
    knowledgeId: key,
    kind: 'rules',
    title: `规则${key}`,
    assetPath: 'rules/rules.yaml',
    body: JSON.stringify({ name: `规则${key}` }),
  }));
  await page.route('**/api/v1/knowledge/collection-test', (route) =>
    route.fulfill({
      json: {
        id: 'collection-test',
        name: '合成知识库',
        activeReleaseId: 'release-test',
        revision: 1,
      },
    }),
  );
  await page.route('**/api/v1/knowledge/collection-test/search?**', (route) =>
    route.fulfill({ json: entries }),
  );
  await page.getByRole('button', { name: '打开', exact: true }).click();
  await page.getByRole('textbox', { name: '检索业务知识', exact: true }).fill('规则');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await page
    .getByRole('row')
    .filter({ hasText: '规则A' })
    .getByRole('button', { name: '阅读', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: '规则A', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/page=1/);
  await page
    .getByRole('row')
    .filter({ hasText: '规则B' })
    .getByRole('button', { name: '阅读', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: '规则B', exact: true })).toBeVisible();
  let finish: (() => void) | undefined;
  const waiting = new Promise<void>((resolve) => {
    finish = resolve;
  });
  await page.route('**/api/v1/knowledge/collection-test/evidence?**', async (route) => {
    await waiting;
    await route.fulfill({ json: { text: 'B专属证据' } });
  });
  const requested = page.waitForRequest('**/api/v1/knowledge/collection-test/evidence?**');
  await page.getByRole('button', { name: '查看证据片段', exact: true }).click();
  await requested;
  await page.goBack();
  await expect(page.getByRole('heading', { name: '规则A', exact: true })).toBeVisible();
  finish?.();
  await expect(page.getByText('B专属证据', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '查看证据片段', exact: true })).toBeEnabled();
});

// 深色主题与原生模态焦点一起验证；关闭后回到唯一的外层导入入口。
test('深色导入弹窗支持键盘关闭并恢复入口焦点', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('c2k-appearance', 'dark'));
  await mount(page);
  const entry = page.getByRole('button', { name: '导入知识库', exact: true });
  await entry.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: '导入知识库', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: 'test-results/knowledge-import-dark.png', fullPage: true });
  await page.getByRole('button', { name: '取消', exact: true }).focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '导入知识库', exact: true })).toHaveCount(0);
  await expect(entry).toBeFocused();
});

for (const width of [380, 900, 1440]) {
  // GitLab和ZIP共用来源关联；三个宽度检查溢出、固定commit和提交结果，截图仅含合成知识。
  test(`GitLab固定提交导入与${width}px布局`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 945 });
    await mount(page);
    await page.getByRole('button', { name: '导入知识库', exact: true }).click();
    await page.getByRole('combobox', { name: '导入方式', exact: true }).focus();
    await page.keyboard.press('ArrowDown');
    await page.getByText('GitLab 知识仓库', { exact: true }).click();
    await chooseSystem(page);
    await page.getByRole('button', { name: '扫描知识目录', exact: true }).click();
    await page.getByRole('checkbox', { name: 'Select all' }).check();
    await page.getByRole('button', { name: '检查选中目录', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '固定提交', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeDisabled();
    await page.getByRole('combobox', { name: '关联来源 fixture-core' }).click();
    await page.locator('.ant-select-item-option').filter({ hasText: '合成仓库' }).click();
    await page.getByRole('combobox', { name: '关联来源 fixture-core' }).press('Tab');
    await expect(page.locator('.ant-select-dropdown:visible')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeEnabled();
    await page.screenshot({ path: `test-results/gitlab-import-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.getByRole('button', { name: '导入候选', exact: true }).click();
    await expect(page.getByText('已导入', { exact: true })).toBeVisible();
  });
}
// 设置管理入口仅授权人员可见；保存和停用不改变平台知识，错误时保留输入。
test('GitLab设置权限、表单和失败保留', async ({ page }) => {
  await mount(
    page,
    ['knowledge.read', 'knowledge.publish', 'knowledge.grant'],
    '/knowledge?collection=collection-test',
  );
  await page.getByRole('button', { name: '知识库设置', exact: true }).click();
  await page.getByRole('tab', { name: 'GitLab', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '项目ID', exact: true })).toHaveValue('7');
  await page.getByRole('button', { name: '测试连接', exact: true }).click();
  await expect(page.getByText('API连接成功 · ' + 'e'.repeat(12), { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '项目ID', exact: true }).fill('99');
  await page.route('**/api/v1/knowledge/collection-test/gitlab', (route) =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 409,
          json: { code: 'GITLAB_BINDING_CHANGED', message: 'GitLab关联已变化，请刷新并重新预览' },
        })
      : route.fallback(),
  );
  await page.getByRole('button', { name: '保存关联', exact: true }).click();
  await expect(page.getByText('GitLab关联已变化，请刷新并重新预览', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '项目ID', exact: true })).toHaveValue('99');
  await expect(page.getByRole('button', { name: '回写 GitLab', exact: true })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/gitlab-settings-desktop.png', fullPage: true });
});

for (const width of [380, 900, 1440]) {
  // 回写需要明确选择和二次确认，窗口变化不溢出；夜间主题覆盖同一设置面板。
  test(`GitLab回写确认与${width}px设置布局`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 945 });
    if (width === 900)
      await page.addInitScript(() => localStorage.setItem('c2k-appearance', 'dark'));
    await mount(
      page,
      ['knowledge.read', 'knowledge.publish', 'knowledge.grant', 'knowledge.evidence.read'],
      '/knowledge?collection=collection-test',
      true,
    );
    await page.route('**/api/v1/knowledge/collection-test/gitlab/exports', async (route) => {
      expect(route.request().postDataJSON()).toEqual({
        releaseId: 'release-test',
        packageId: '11111111-1111-4111-8111-111111111111',
        revision: 1,
      });
      await route.fulfill({ json: { branch: 'c2k/package/release-1', commit: 'f'.repeat(40) } });
    });
    await page.getByRole('button', { name: '知识库设置', exact: true }).click();
    await page.getByRole('tab', { name: 'GitLab', exact: true }).click();
    const button = page.getByRole('button', { name: '回写 GitLab', exact: true });
    await expect(button).toBeDisabled();
    await page.getByRole('combobox', { name: '回写知识包', exact: true }).click();
    await page.locator('.ant-select-item-option').filter({ hasText: '合成退款包' }).click();
    await expect(button).toBeEnabled();
    await page.screenshot({ path: `test-results/gitlab-settings-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await button.click();
    await expect(page.getByText('回写已发布知识包？', { exact: true })).toBeVisible();
    await page
      .locator('.ant-popconfirm')
      .getByRole('button', { name: '回写 GitLab', exact: true })
      .click();
    await expect(
      page.getByText('已回写分支 c2k/package/release-1 · ffffffffffff', { exact: true }),
    ).toBeVisible();
  });
}

// 固定正文路由按JSON转义预算读取；大文件预览与候选、审核、发布三种入口保持一致。
test('大知识正文的JSON转义不触发旧响应预算，契约仍验证原文', async ({ page }) => {
  await page.goto('/diagnostics');
  const content = '\\"\n'.repeat(700000);
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      json: {
        path: 'domains/overview.md',
        ...(url.pathname.endsWith('/file') ? {} : { sha256: 'a'.repeat(64) }),
        content,
        ...(url.pathname.endsWith('/file')
          ? { releaseId: 'release-test', packageId: '11111111-1111-4111-8111-111111111111' }
          : {}),
      },
    });
  });
  const lengths = await page.evaluate(async () => {
    const path = '/src/api.ts';
    const api = await import(path);
    const candidate = await api.getCandidateContent('candidate-test', 'domains/overview.md');
    const review = await api.getReviewContent('review-test', 'domains/overview.md');
    const published = await api.knowledgeFile(
      'collection-test',
      '11111111-1111-4111-8111-111111111111',
      'domains/overview.md',
      'release-test',
    );
    return [candidate.content.length, review.content.length, published.content.length];
  });
  expect(lengths).toEqual([content.length, content.length, content.length]);
});

// 多根固定提交分页、逐根失败隔离与显式重试；已成功项不再次提交，不触发发布。
test('GitLab批量分页去重、独立校验失败与导入重试', async ({ page }) => {
  await mount(page);
  let scans = 0;
  let attempts = 0;
  const imported: string[] = [];
  await page.route('**/gitlab/scan', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown> | null;
    scans++;
    if (scans > 1) {
      expect(body).toEqual({ commit: 'e'.repeat(40), revision: 1, page: 2 });
    }
    return route.fulfill({
      json: {
        commit: 'e'.repeat(40),
        revision: 1,
        directories:
          scans === 1 ? ['knowledge/a', 'knowledge/b'] : ['knowledge/a', 'knowledge/invalid'],
        nextPage: scans === 1 ? 2 : 0,
      },
    });
  });
  await page.route('**/gitlab/inspect', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    expect(body.commit).toBe('e'.repeat(40));
    expect(body.revision).toBe(1);
    return body.directory === 'knowledge/invalid'
      ? route.fulfill({
          status: 422,
          json: { code: 'INVALID_KNOWLEDGE', message: '知识契约不完整' },
        })
      : route.fulfill({ json: { commit: 'e'.repeat(40), revision: 1, report } });
  });
  await page.route('**/gitlab/imports', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    imported.push(String(body.directory));
    if (body.directory === 'knowledge/b' && attempts++ === 0)
      return route.fulfill({ status: 502, json: { code: 'UNAVAILABLE', message: '连接暂不可用' } });
    return route.fulfill({
      json: {
        id: source.id,
        digest: 'a'.repeat(64),
        archiveBytes: 120,
        createdAt: '2026-12-14T00:00:00Z',
        mode: 'IMPORTED',
      },
    });
  });
  await page.getByRole('button', { name: '导入知识库', exact: true }).click();
  await page.getByRole('combobox', { name: '导入方式', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.getByText('GitLab 知识仓库', { exact: true }).click();
  await chooseSystem(page);
  await page.getByRole('button', { name: '扫描知识目录', exact: true }).click();
  await page.getByRole('button', { name: '加载更多目录', exact: true }).click();
  await expect(page.getByText('knowledge/a', { exact: true })).toHaveCount(1);
  await page.getByRole('checkbox', { name: 'Select all' }).check();
  await page.getByRole('button', { name: '检查选中目录', exact: true }).click();
  await expect(page.getByText('知识契约不完整', { exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: '关联来源 fixture-core' }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: '合成仓库' }).click();
  await page.locator('.ant-modal-title').click();
  await page.getByRole('button', { name: '导入候选', exact: true }).click();
  await expect(page.getByText('连接暂不可用', { exact: true })).toBeVisible();
  await expect(page.getByText('已导入', { exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: '导入候选', exact: true }).click();
  await expect(page.getByText('已导入', { exact: true })).toHaveCount(2);
  expect(imported).toEqual(['knowledge/a', 'knowledge/b', 'knowledge/b']);
});

// 多包当前快照继承的旧包即便不是activeRelease，也必须同时支持激活及显式审核版本升级。
test('继承历史包同时显示激活与升级审核版本，升级不自动切换旧快照', async ({ page }) => {
  await mount(
    page,
    ['knowledge.read', 'knowledge.publish'],
    '/knowledge?collection=collection-test',
    true,
  );
  const legacy = {
    id: 'legacy-release',
    collectionId: 'collection-test',
    candidateId: 'candidate-old',
    reviewId: 'review-old',
    digest: 'a'.repeat(64),
    state: 'READY',
    message: '旧发布',
    createdAt: '2026-12-01T00:00:00Z',
    reviewedArtifact: false,
  };
  await page.route('**/api/v1/knowledge/collection-test/releases', async (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        reviewId: 'review-old',
        revision: 0,
        upgradeReleaseId: 'legacy-release',
        packageId: '',
        packageName: '',
      });
      return route.fulfill({
        json: { ...legacy, id: 'new-reviewed-release', reviewedArtifact: true, state: 'QUEUED' },
      });
    }
    return route.fulfill({ json: [legacy] });
  });
  await page.route('**/api/v1/knowledge/collection-test/packages', (route) =>
    route.fulfill({
      json: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          name: '继承历史包',
          originReleaseId: 'legacy-release',
        },
      ],
    }),
  );
  await page.getByRole('button', { name: '刷新知识', exact: true }).click();
  await page.getByRole('button', { name: '知识库设置', exact: true }).click();
  await page.getByRole('tab', { name: '发布历史', exact: true }).click();
  await expect(page.getByRole('button', { name: '激活', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '升级审核版本', exact: true }).click();
  await expect(page.getByText('升级此包的审核版本？', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '构建审核版本', exact: true }).click();
  await expect(page.getByRole('button', { name: '构建审核版本', exact: true })).not.toBeVisible();
});

/** 未指定系统时不查询全量仓库；切换系统清空包和映射，避免错误归属导入。 */
test('导入按系统查询仓库，切换系统清空旧包与映射', async ({ page }) => {
  await mount(page);
  const systems: string[] = [];
  await page.route('**/api/v1/systems', (route) =>
    route.fulfill({
      json: [
        { id: 'product', name: '合成系统', description: '' },
        { id: 'payment', name: '支付系统', description: '' },
      ],
    }),
  );
  await page.route('**/api/v1/sources?**', (route) => {
    const system = new URL(route.request().url()).searchParams.get('systemId') ?? '';
    systems.push(system);
    return route.fulfill({
      json: {
        items: system === 'product' ? [source] : [],
        page: 1,
        total: system === 'product' ? 1 : 0,
      },
    });
  });
  await page.getByRole('button', { name: '导入知识库', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '所属系统', exact: true })).toBeVisible();
  expect(systems).toEqual([]);
  await chooseSystem(page);
  await page.locator('input[type=file]').setInputFiles({
    name: 'skill.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('synthetic'),
  });
  await page.getByRole('combobox', { name: '关联来源 fixture-core' }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: '合成仓库' }).click();
  await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeEnabled();
  await page.getByRole('combobox', { name: '所属系统', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.locator('.ant-select-item-option').filter({ hasText: '支付系统' }).click();
  await expect(page.getByRole('combobox', { name: '关联来源 fixture-core' })).toHaveCount(0);
  await expect(page.getByText('skill.zip', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '导入候选', exact: true })).toBeDisabled();
  await expect.poll(() => systems).toContain('payment');
  expect(systems.every(Boolean)).toBe(true);
});
