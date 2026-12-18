/** 工单流程信息层级验收；使用合成API覆盖准备、执行、成果、审核与发布，不启动模型或改写真实业务。 */
import { expect, test, type Page } from '@playwright/test';
import type {
  AnalysisTask,
  CandidateReport,
  CandidateSummary,
  Review,
  Workorder,
} from '@c2k/contracts';

/** @param page 独立同源页面 @param state 执行状态，DRAFT表示准备页 @param reviewState 当前候选审核状态 @param writable 是否具备写入动作 @param publicationState 服务端发布状态，NONE表示尚未发布 @param permissions 自定义权限用于隔离验证 @returns 已挂载真实工单页的合成工单，供后续覆盖发布状态；默认写请求拒绝 */
async function fixture(
  page: Page,
  state = 'SUCCEEDED',
  reviewState = 'CONFIRMED',
  writable = true,
  publicationState: Workorder['publicationState'] = 'NONE',
  permissions?: string[],
): Promise<Workorder> {
  const task: AnalysisTask = {
    id: 'task',
    sourceId: 'repo',
    sourceName: '商品仓库',
    sourceRevision: 0,
    branch: 'main',
    deviceId: 'device',
    deviceName: '研发设备',
    name: '商品中心逆向',
    revision: 0,
    attemptNumber: 1,
    attemptId: 'attempt',
    state,
    commitId: '',
    archiveSha256: '',
    fileCount: 0,
    archiveBytes: 0,
    message: state === 'FAILED' ? '设备网络中断，请检查连接后重试' : '',
    createdAt: '2026-12-02T01:00:00Z',
    updatedAt: '2026-12-02T01:01:00Z',
    product: 'retail',
    domain: 'product',
    scope: '商品上架到下架',
    documentsChoice: 'NONE',
    sources: [],
    candidateId: state === 'SUCCEEDED' ? '11111111-1111-4111-8111-111111111111' : '',
    agentId: 'claude',
  };
  const order: Workorder = {
    id: 'order',
    publicationState,
    revision: 0,
    definition: {
      systemId: 'product',
      name: '商品中心逆向',
      product: 'retail',
      domain: 'product',
      scope: '商品上架到下架',
      documentsChoice: 'NONE',
      sources: [],
      deviceId: 'device',
      agentId: 'claude',
      requestId: null,
    },
    currentTaskId: state === 'DRAFT' ? '' : 'task',
    executionIds: state === 'DRAFT' ? [] : ['task'],
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
  const summary: CandidateSummary = {
    id: '11111111-1111-4111-8111-111111111111',
    digest: 'a'.repeat(64),
    archiveBytes: 42,
    createdAt: task.createdAt,
    mode: 'EXECUTED',
    name: task.name,
    product: task.product,
    domain: task.domain,
    scope: task.scope,
    reviewState,
    reviewId: reviewState === 'UNSUBMITTED' ? '' : 'review',
    taskId: task.id,
  };
  const report: CandidateReport = {
    version: '1',
    digest: summary.digest,
    mode: 'EXECUTED',
    skillVersion: '1.0.2',
    contractVersion: '2.0',
    assets: [{ path: 'domains/overview.md', sha256: summary.digest, bytes: 42, meta: {} }],
  };
  const review: Review = {
    id: 'review',
    candidateId: summary.id,
    digest: summary.digest,
    submitterId: 'member',
    reviewerId: 'reviewer',
    method: 'ASSIGNED',
    state:
      reviewState === 'CONFIRMED'
        ? 'CONFIRMED'
        : reviewState === 'REJECTED'
          ? 'REJECTED'
          : 'PENDING',
    revision: 0,
    comment: reviewState === 'CONFIRMED' ? '业务边界已核对' : '',
    createdAt: task.createdAt,
    decidedAt: task.updatedAt,
    submitterName: '操作员',
    reviewerName: '业务审核员',
    name: task.name,
  };
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== 'GET')
      return route.fulfill({
        status: 403,
        json: { code: 'FORBIDDEN', message: '合成验收不允许写入' },
      });
    if (path === '/api/v1/auth/session')
      return route.fulfill({
        json: {
          id: 'member',
          username: 'operator',
          displayName: '操作员',
          tenantName: '合成企业',
          role: 'MEMBER',
          permissions: permissions ?? [
            'analysis.read',
            'candidate.read',
            'review.read',
            ...(writable
              ? [
                  'analysis.create',
                  'analysis.cancel',
                  'analysis.retry',
                  'candidate.delete',
                  'workorder.delete',
                  'review.submit',
                  'knowledge.publish',
                ]
              : []),
          ],
          navigation: [
            {
              path: '/workorders',
              title: '逆向工单',
              group: 'runtime',
              groupTitle: '工作台',
              groupOrder: 0,
              permission: 'analysis.read',
              visible: true,
            },
          ],
        },
      });
    if (path === '/api/v1/workorders')
      return route.fulfill({ json: { items: [order], total: 1, page: 1 } });
    if (path === '/api/v1/workorders/order') return route.fulfill({ json: order });
    if (path === '/api/v1/analyses/task') return route.fulfill({ json: task });
    if (path === '/api/v1/tasks/task/attempts') {
      const {
        product: _product,
        domain: _domain,
        scope: _scope,
        documentsChoice: _choice,
        sources: _sources,
        candidateId: _candidate,
        agentId: _agent,
        ...attempt
      } = task;
      return route.fulfill({ json: [attempt] });
    }
    if (path === '/api/v1/candidates/11111111-1111-4111-8111-111111111111')
      return route.fulfill({ json: report });
    if (path === '/api/v1/candidates/11111111-1111-4111-8111-111111111111/summary')
      return route.fulfill({ json: summary });
    if (path === '/api/v1/candidates/11111111-1111-4111-8111-111111111111/content')
      return route.fulfill({
        json: {
          path: 'domains/overview.md',
          sha256: summary.digest,
          content: '# 商品业务概览\n\n商品上架、调价与下架流程。',
        },
      });
    if (path === '/api/v1/reviews/review') return route.fulfill({ json: review });
    if (path === '/api/v1/analyses/task/events' || path === '/api/v1/devices')
      return route.fulfill({ json: [] });
    if (path === '/api/v1/systems')
      return route.fulfill({ json: [{ id: 'product', name: '商品中心', description: '' }] });
    if (path === '/api/v1/knowledge/review/review/target')
      return route.fulfill({
        json: {
          systemId: 'product',
          id: 'knowledge',
          name: '商品中心',
          activeReleaseId: '',
          revision: 0,
        },
      });
    if (path === '/api/v1/sources')
      return route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 20 } });
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '合成身份未授权' } });
  });
  await page.goto('/workorders?workorder=order');
  return order;
}

for (const width of [380, 900, 1440]) {
  test(`成果聚焦、审核折叠和发布操作 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 960 });
    await fixture(page);
    await expect(page.locator('.knowledge-markdown')).toContainText('商品业务概览');
    for (const name of ['执行过程', '知识成果']) {
      const tab = page.getByRole('tab', { name, exact: true });
      await expect(tab).toBeInViewport();
    }
    await expect(page.locator('.execution-attempt-line')).toContainText('审核通过');
    await expect(page.locator('.execution-attempt-line')).not.toContainText('成果待审核');
    await expect(page.getByText('业务边界已核对', { exact: true })).toBeHidden();
    await page.getByRole('button', { name: /审核记录$/ }).click();
    await expect(page.getByText('业务边界已核对', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: /审核记录$/ }).click();
    await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toBeVisible();
    await page.getByRole('tab', { name: '执行过程', exact: true }).click();
    await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
    await page.getByRole('tab', { name: '知识成果', exact: true }).click();
    await page.reload();
    await expect(page.getByRole('tab', { name: '知识成果', selected: true })).toBeVisible();
    await expect(page.locator('.knowledge-markdown')).toContainText('商品业务概览');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `.local/workorder-focus-${width}.png`, fullPage: false });
  });
}

test('准备与失败执行突出当前操作，保持详情抽屉和重试权限', async ({ page }) => {
  await fixture(page, 'DRAFT');
  await expect(page.getByLabel('工单名称', { exact: true })).toHaveValue('商品中心逆向');
  await expect(page.getByRole('button', { name: '开始逆向', exact: true })).toBeVisible();
  await page.screenshot({ path: '.local/workorder-focus-preparation.png', fullPage: false });
  await expect(page.getByRole('tab', { name: '知识成果', exact: true })).toHaveCount(0);
  await fixture(page, 'FAILED');
  await expect(page.getByRole('alert')).toContainText('设备网络中断');
  await expect(page.getByRole('button', { name: '重新执行', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '执行详情', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('商品上架到下架');
});

for (const state of ['UNSUBMITTED', 'PENDING', 'REJECTED']) {
  test(`审核状态与动作一致 ${state}`, async ({ page }) => {
    await fixture(page, 'SUCCEEDED', state);
    await expect(page.locator('.knowledge-markdown')).toBeVisible();
    await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '提交审核', exact: true })).toHaveCount(
      state === 'PENDING' ? 0 : 1,
    );
  });
}

test('只读成果无空操作栏且不能发布或删除', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 620 });
  await fixture(page, 'SUCCEEDED', 'CONFIRMED', false);
  await expect(page.locator('.knowledge-markdown')).toBeVisible();
  await expect(page.locator('.workorder-outcome-actions')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '删除', exact: true })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: '执行过程', exact: true })).toBeInViewport();
});

test('执行中以日志为主且取消入口按动作显示', async ({ page }) => {
  await fixture(page, 'RUNNING');
  await expect(page.getByRole('tab', { name: '执行过程', selected: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '执行日志' })).toBeVisible();
  await expect(page.getByRole('button', { name: '取消执行', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: '知识成果', exact: true })).toHaveCount(0);
  await page.screenshot({ path: '.local/workorder-focus-running.png', fullPage: false });
  await fixture(page, 'RUNNING', 'CONFIRMED', false);
  await expect(page.locator('.execution-attempt-line')).toContainText('执行中');
  await expect(page.getByRole('button', { name: '取消执行', exact: true })).toHaveCount(0);
});

test('成果读取失败清空正文且不展示发布入口', async ({ page }) => {
  await fixture(page);
  await expect(page.locator('.knowledge-markdown')).toBeVisible();
  await page.route('**/api/v1/candidates/*/summary', (route) =>
    route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '成果权限已撤销' } }),
  );
  await page.getByRole('button', { name: '重新加载工单', exact: true }).click();
  await expect(page.locator('.ant-notification-topRight')).toContainText('成果权限已撤销');
  await expect(page.locator('.knowledge-markdown')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
});

test('深色成果页保留阅读焦点和文件目录', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('c2k-appearance', 'dark'));
  await fixture(page);
  await expect(page.locator('.knowledge-markdown')).toBeVisible();
  const logs = page.getByRole('tab', { name: '执行过程', exact: true });
  await logs.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: /知识成果$/ })).toBeFocused();
  await expect(page.getByRole('tree')).toBeVisible();
  await page.screenshot({ path: '.local/workorder-focus-dark.png', fullPage: false });
});

for (const width of [380, 900, 1440]) {
  test(`发布完成关闭工单且刷新不恢复发布入口 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 960 });
    await fixture(page, 'SUCCEEDED', 'CONFIRMED', true, 'READY');
    await expect(page.locator('.execution-attempt-line')).toContainText('已完成');
    await expect(page.locator('.workorder-summary .ant-steps-item-finish')).toHaveCount(5);
    await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
    await expect(page.locator('.workorder-outcome-actions')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.execution-attempt-line')).toContainText('已完成');
    await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
    await expect(page.locator('.ant-tabs-tabpane-active .knowledge-markdown')).toContainText(
      '商品业务概览',
    );
    await expect(page.getByRole('tab', { name: '知识成果', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await page.screenshot({
      path: `.local/workorder-completed-${width}.png`,
      fullPage: false,
      animations: 'disabled',
    });
    await page.goto('/workorders');
    await expect(page.getByRole('cell', { name: '已完成', exact: true })).toBeVisible();
  });
}

for (const publicationState of ['QUEUED', 'BUILDING', 'FAILED'] as const) {
  test(`发布状态与操作一致 ${publicationState}`, async ({ page }) => {
    await fixture(page, 'SUCCEEDED', 'CONFIRMED', true, publicationState);
    await expect(page.locator('.execution-attempt-line')).toContainText(
      publicationState === 'FAILED' ? '发布失败' : '发布中',
    );
    await expect(page.locator('.workorder-summary .ant-steps-item-finish')).toHaveCount(4);
    if (publicationState === 'FAILED') {
      await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
    }
  });
}

test('当前页面轮询识别发布完成，无需刷新', async ({ page }) => {
  const order = await fixture(page, 'SUCCEEDED', 'CONFIRMED', true, 'BUILDING');
  await expect(page.locator('.execution-attempt-line')).toContainText('发布中');
  // 覆盖工单读结果模拟后台完成，其余任务与候选仍走相同合成契约。
  await page.route('**/api/v1/workorders/order', (route) =>
    route.fulfill({
      json: { ...order, publicationState: 'READY' },
    }),
  );
  await expect(page.locator('.execution-attempt-line')).toContainText('已完成', { timeout: 15000 });
  await expect(page.locator('.workorder-summary .ant-steps-item-finish')).toHaveCount(5);
});

/** 工单状态读取临时失败仍会恢复轮询，避免后台已完成而当前页永久丢失状态。 */
test('工单状态临时失败后恢复完成状态', async ({ page }) => {
  test.setTimeout(40000);
  const order = await fixture(page, 'SUCCEEDED', 'CONFIRMED', true, 'BUILDING');
  await expect(page.locator('.execution-attempt-line')).toContainText('发布中');
  let reads = 0;
  await page.route('**/api/v1/workorders/order', (route) => {
    reads++;
    return reads === 1
      ? route.fulfill({ status: 503, json: { code: 'UNAVAILABLE', message: '合成网络暂时不可用' } })
      : route.fulfill({ json: { ...order, publicationState: 'READY' } });
  });
  await expect(page.locator('.execution-attempt-line')).toContainText('已完成', { timeout: 30000 });
  expect(reads).toBeGreaterThanOrEqual(2);
});

/** 发布生命周期可由本人工单状态判断，不依赖候选正文阅读权限。 */
test('没有候选阅读权限时发布阶段仍正确', async ({ page }) => {
  await fixture(page, 'SUCCEEDED', 'CONFIRMED', false, 'BUILDING');
  await page.route('**/api/v1/candidates/**', (route) =>
    route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '无候选权限' } }),
  );
  await page.reload();
  await expect(page.locator('.execution-attempt-line')).toContainText('发布中');
  await expect(page.locator('.workorder-summary .ant-steps-item-finish')).toHaveCount(4);
  await expect(page.getByRole('button', { name: '发布到知识库', exact: true })).toHaveCount(0);
});

/** 完成工单允许有权成员清理列表，确认必须说明知识不受影响；无权成员不展示入口。 */
test('已完成工单删除权限与确认后果', async ({ page }) => {
  await fixture(page, 'SUCCEEDED', 'CONFIRMED', true, 'READY');
  await page.goto('/workorders');
  await page.getByRole('button', { name: '更多', exact: true }).click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await expect(
    page.getByText(
      '删除后工单将移出列表且不能恢复；已发布知识不受影响，执行、审核和发布记录保留。',
      { exact: true },
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await fixture(page, 'SUCCEEDED', 'CONFIRMED', false, 'READY');
  await page.goto('/workorders');
  await expect(page.getByRole('button', { name: '更多', exact: true })).toHaveCount(0);
});

for (const state of ['QUEUED', 'BUILDING'] as const) {
  test(`发布在途不提供工单删除 ${state}`, async ({ page }) => {
    await fixture(page, 'SUCCEEDED', 'CONFIRMED', true, state);
    await page.goto('/workorders');
    await expect(page.getByRole('button', { name: '更多', exact: true })).toHaveCount(0);
  });
}

test('修改配置仅预填，手动保存后才创建修订草稿', async ({ page }) => {
  const order = await fixture(page, 'FAILED');
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } }),
  );
  const writes: string[] = [];
  await page.route('**/api/v1/workorders/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    writes.push(route.request().postDataJSON().definition.name);
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '合成保存拒绝' } });
  });
  await page.getByRole('button', { name: '修改配置' }).click();
  const field = page.getByLabel('工单名称', { exact: true });
  await expect(field).toHaveValue(`${order.definition.name}（修订）`);
  await field.fill('手动修订');
  await field.blur();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: '保存草稿' }).click();
  await expect.poll(() => writes).toEqual(['手动修订']);
  await expect(field).toHaveValue('手动修订');
});

/** 系统切换重新请求本系统仓库并清除旧选择，编辑不会自动保存工单。 */
test('切换所属系统清除已选仓库且不自动保存', async ({ page }) => {
  await fixture(page, 'DRAFT');
  const requests: string[] = [];
  const writes: string[] = [];
  await page.route('**/api/v1/systems', (route) =>
    route.fulfill({
      json: [
        { id: 'product', name: '商品中心', description: '' },
        { id: 'payment', name: '支付中心', description: '' },
      ],
    }),
  );
  await page.route('**/api/v1/sources?**', (route) => {
    const system = new URL(route.request().url()).searchParams.get('systemId') ?? '';
    requests.push(system);
    return route.fulfill({
      json: {
        items: [
          {
            id: system + '-repo',
            name: system === 'payment' ? '支付仓库' : '商品仓库',
            kind: 'REPOSITORY',
            locator: 'https://example.invalid/repo.git',
            branch: 'main',
            enabled: true,
            revision: 0,
            canAnalyze: true,
          },
        ],
        total: 1,
        page: 1,
      },
    });
  });
  await page.route('**/api/v1/workorders/*', (route) => {
    if (route.request().method() === 'GET') return route.fallback();
    writes.push(route.request().method());
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '合成拒绝保存' } });
  });
  await page.reload();
  const table = page.locator('.workorder-source-table');
  await expect(table).toContainText('商品仓库');
  await table.getByRole('checkbox').check();
  await expect(page.getByLabel('已选来源')).toContainText('商品仓库');
  await page.getByRole('combobox', { name: '所属系统', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.locator('.ant-select-item-option').filter({ hasText: '支付中心' }).click();
  await expect(table).toContainText('支付仓库');
  await expect(page.getByLabel('已选来源')).toHaveCount(0);
  await expect(table.getByRole('checkbox')).not.toBeChecked();
  expect(requests).toContain('payment');
  expect(writes).toEqual([]);
  await page.screenshot({ path: '.local/workorder-system-changed.png', fullPage: true });
});

/** 从运行中工单查看配置与记录，返回日志时固定当前尝试。 */
test('工单配置及执行记录可直接打开对应日志', async ({ page }) => {
  await fixture(page, 'RUNNING');
  await page.getByRole('tab', { name: '工单配置' }).click();
  await expect(page.getByRole('tabpanel')).toContainText('业务范围');
  await page.getByRole('tab', { name: '执行记录' }).click();
  await page.getByRole('button', { name: '查看日志' }).first().click();
  await expect(page.getByRole('tab', { name: '执行过程' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
/** 工单名称、阶段与创建人共同提交，清空查询时不保留旧条件。 */
test('工单筛选和重置请求', async ({ page }) => {
  await fixture(page, 'DRAFT');
  await page.goto('/workorders');
  await expect(page.getByRole('button', { name: '继续编辑' })).toBeVisible();
  await page.getByLabel('搜索工单', { exact: true }).fill('商品');
  await page.getByLabel('创建人', { exact: true }).fill('admin');
  await page.getByText('全部状态', { exact: true }).click();
  await page
    .locator('.ant-select-item-option-content')
    .filter({ hasText: /^草稿$/ })
    .click();
  const query = page.waitForRequest((r) => new URL(r.url()).searchParams.has('creator'));
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  expect(Object.fromEntries(new URL((await query).url()).searchParams)).toMatchObject({
    keyword: '商品',
    creator: 'admin',
    state: 'DRAFT',
  });
  const reset = page.waitForRequest((r) => new URL(r.url()).pathname === '/api/v1/workorders');
  await page.getByRole('button', { name: '重置', exact: true }).click();
  expect(new URL((await reset).url()).searchParams.has('creator')).toBe(false);
});

/** 仅有工单读取权限时不请求目录，也不承诺可阅读已发布成果。 */
test('只读工单不越权请求目录或提示查看成果', async ({ page }) => {
  const catalog: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/systems') catalog.push(request.url());
  });
  await fixture(page, 'SUCCEEDED', 'CONFIRMED', false, 'READY', ['analysis.read']);
  await page.goto('/workorders');
  await expect(page.getByRole('button', { name: '查看详情' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: '所属系统' })).toHaveCount(0);
  expect(catalog).toEqual([]);
});
/** 处于审核中的工单即使有删除动作权限也不能删除。 */
test('待审核工单不可删除，有目录权限时可见所属系统', async ({ page }) => {
  const order = await fixture(page, 'SUCCEEDED', 'PENDING', true, 'NONE', [
    'analysis.read',
    'candidate.read',
    'source.analyze',
    'workorder.delete',
    'catalog.read',
  ]);
  await page.route('**/api/v1/workorders?*', (route) =>
    route.fulfill({ json: { items: [{ ...order, state: 'PENDING' }], total: 1, page: 1 } }),
  );
  await page.goto('/workorders');
  await expect(page.getByRole('cell', { name: '待审核', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: '商品中心', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '更多', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '查看成果', exact: true })).toBeVisible();
});

test('自动增量草稿锁定目标，启动时原样提交定义和并发版本', async ({ page }) => {
  const order = await fixture(page, 'RUNNING');
  const task = await page.evaluate(async () => (await fetch('/api/v1/analyses/task')).json());
  order.definition.sources = [
    {
      sourceId: 'repo',
      revision: 7,
      alias: 'price',
      paths: ['src/price'],
      branch: 'master',
      directorySelectionId: null,
    },
  ];
  Object.assign(order, {
    currentTaskId: '',
    state: 'DRAFT',
    revision: 9,
    updateMode: 'UPDATE',
    packageId: 'pack',
  });
  const writes: unknown[] = [];
  await page.route('**/api/v1/workorders/order', (route) => route.fulfill({ json: order }));
  await page.route('**/api/v1/auth/csrf', (route) =>
    route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic' } }),
  );
  await page.route('**/api/v1/workorders/order/execute', (route) => {
    writes.push(route.request().postDataJSON());
    order.currentTaskId = 'task';
    order.state = 'RUNNING';
    return route.fulfill({ json: task });
  });
  await page.reload();
  await expect(page.getByText('price · master · src/price')).toBeVisible();
  await expect(page.getByRole('button', { name: '保存草稿' })).toHaveCount(0);
  await page.getByRole('button', { name: '开始增量逆向' }).click();
  await expect(page.getByRole('button', { name: '执行详情' })).toBeVisible();
  expect(writes).toEqual([{ revision: 9, definition: order.definition }]);
});
