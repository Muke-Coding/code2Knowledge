/** 使用合成服务响应验证真实知识更新界面；不替代企业 Git、Agent、角色和事务集成验收。 */
import { test, expect, type Page } from '@playwright/test';
/** @param page 浏览器会话 @param canUpdate 合成会话是否包含逆向和证据阅读动作 @returns 记录通过 CSRF 保护的合成写入，只供断言。 */
async function fixture(page: Page, canUpdate = true) {
  const writes: Record<string, string>[] = [];
  const states = ['UNCHECKED', 'CHANGED', 'CURRENT', 'CALIBRATE'];
  const rows = states.map((state, i) => ({
    packageId: String(i),
    name: ['商品价格', '商品分类', '商品库存', '历史商品'][i],
    originReleaseId: 'publish',
    state,
    changedFiles: i === 1 ? 3 : 0,
    checkedAt: i ? '2026-12-01T12:00:00Z' : '',
    workorderId: '',
    message: '',
    canCalibrate: true,
    relatedSystems: i === 1 ? ['交易中心'] : [],
  }));
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    if (path.endsWith('/auth/session'))
      return route.fulfill({
        json: {
          id: 'owner',
          username: 'operator',
          displayName: '操作员',
          tenantName: '合成企业',
          role: 'MEMBER',
          permissions: [
            'knowledge.read',
            'review.read',
            'catalog.read',
            ...(canUpdate
              ? [
                  'catalog.update',
                  'source.read',
                  'source.analyze',
                  'knowledge.evidence.read',
                  'device.read',
                  'analysis.read',
                  'analysis.create',
                ]
              : []),
          ],
          navigation: [
            {
              path: '/knowledge',
              title: '知识库',
              group: 'knowledge',
              groupTitle: '知识库',
              groupOrder: 0,
              permission: 'knowledge.read',
              visible: true,
            },
            {
              path: '/systems',
              title: '系统管理',
              group: 'resources',
              groupTitle: '资源管理',
              groupOrder: 1,
              permission: 'catalog.read',
              visible: true,
            },
            {
              path: '/reviews',
              title: '待我审核',
              group: 'runtime',
              groupTitle: '工作台',
              groupOrder: 2,
              permission: 'review.read',
              visible: true,
            },
          ],
        },
      });
    if (path.endsWith('/csrf'))
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic' } });
    if (path.endsWith('/systems'))
      return route.fulfill({ json: [{ id: 'system', name: '商品中心', description: '系统示例' }] });
    if (path.endsWith('/knowledge'))
      return route.fulfill({
        json: {
          items: [
            {
              id: 'knowledge',
              name: '商品中心',
              revision: 1,
              systemId: 'system',
              activeReleaseId: 'publish',
            },
          ],
          page: 1,
          total: 1,
        },
      });
    if (path.endsWith('/devices'))
      return route.fulfill({
        json: [
          {
            id: 'pc',
            name: '开发设备',
            os: 'Windows',
            arch: 'x64',
            version: '1',
            status: 'ONLINE',
            lastSeen: '',
          },
        ],
      });
    if (path.endsWith('/runtimes'))
      return route.fulfill({
        json: {
          scannedAt: '',
          agents: JSON.stringify([{ id: 'codex', state: 'FOUND', version: '1.0.0' }]),
        },
      });
    if (path.endsWith('/status')) return route.fulfill({ json: rows });
    if (path.endsWith('/reviews/review'))
      return route.fulfill({
        json: {
          id: 'review',
          candidateId: 'candidate',
          name: '商品价格',
          digest: 'a'.repeat(64),
          submitterId: 'operator',
          reviewerId: 'owner',
          submitterName: '操作员',
          reviewerName: '审核员',
          method: 'ASSIGNED',
          state: 'PENDING',
          revision: 0,
          comment: '',
          createdAt: '2026-12-01T12:00:00Z',
          decidedAt: '',
        },
      });
    if (path.endsWith('/report'))
      return route.fulfill({
        json: {
          version: '1',
          digest: 'a'.repeat(64),
          mode: 'EXECUTED',
          skillVersion: '1.0.2',
          contractVersion: '2.0',
          assets: [],
        },
      });
    if (path.endsWith('/diff/candidate') && url.searchParams.get('reviewId') === 'review')
      return route.fulfill({
        json: {
          packageId: '0',
          mode: 'UPDATE',
          changes: [
            { path: 'rules.md', action: 'UPDATE', before: '原价', after: '门店价格' },
            { path: 'remove.md', action: 'DELETE', before: '<b>已废弃</b>', after: '' },
          ],
        },
      });
    if (req.method() !== 'GET') {
      expect(req.headers()['x-csrf-token']).toBe('synthetic');
      const input = req.postDataJSON();
      writes.push(input);
      if (path.endsWith('/run')) {
        const row = rows[Number(input.packageId)]!;
        if (input.mode === 'CHECK') {
          row.state = 'CHANGED';
          row.changedFiles = 2;
        } else {
          row.state = 'RUNNING';
          row.workorderId = 'job';
        }
        return route.fulfill({ json: row });
      }
    }
    if (path.endsWith('/update-policy/system'))
      return route.fulfill({
        json: {
          trigger: 'MANUAL',
          action: 'NOTIFY',
          time: '02:00',
          deviceId: '',
          agentId: '',
          revision: 2,
          configured: false,
          state: '',
        },
      });
    return route.fulfill({ json: [] });
  });
  return writes;
}
for (const width of [380, 900, 1440]) {
  test(`知识更新选择与批量派发 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 810 });
    if (width === 900)
      await page.addInitScript(() => localStorage.setItem('c2k-appearance', 'dark'));
    const writes = await fixture(page);
    await page.goto('/knowledge');
    const entry = page.getByRole('button', { name: '更新知识' });
    await entry.focus();
    await page.keyboard.press('Enter');
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('button', { name: '开始增量逆向（1）' })).toBeEnabled();
    await expect(drawer.getByLabel('选择商品库存')).toBeDisabled();
    await expect(drawer.getByText('建议一并检查：交易中心')).toBeVisible();
    await drawer.getByRole('button', { name: '全量校准' }).click();
    await page.getByRole('button', { name: '取消', exact: true }).click();
    expect(writes).toHaveLength(0);
    await drawer.getByRole('button', { name: '检查全部更新' }).click();
    await expect(drawer.getByRole('button', { name: '开始增量逆向（3）' })).toBeEnabled();
    await drawer.getByLabel('选择商品库存').uncheck();
    await page.screenshot({ path: `.local/incremental-${width}.png` });
    await drawer.getByRole('button', { name: '开始增量逆向（2）' }).click();
    await expect(drawer.getByRole('link', { name: '工单' })).toHaveCount(2);
    expect(writes.map((row) => [row.mode, row.packageId])).toEqual([
      ['CHECK', '0'],
      ['CHECK', '1'],
      ['CHECK', '2'],
      ['UPDATE', '0'],
      ['UPDATE', '1'],
    ]);
    expect(new Set(writes.map((item) => item.requestId)).size).toBe(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
  });
}
test('只读成员不显示知识更新、策略维护', async ({ page }) => {
  await fixture(page, false);
  await page.goto('/knowledge');
  await expect(page.getByRole('button', { name: '商品中心' })).toBeVisible();
  await expect(page.getByRole('button', { name: '更新知识' })).toHaveCount(0);
  await page.goto('/systems');
  await expect(page.getByText('系统示例')).toBeVisible();
  await expect(page.getByRole('button', { name: '更新策略' })).toHaveCount(0);
});
test('自动更新默认关闭，策略显式选择设备与 CLI，切换触发器不提交隐藏密钥', async ({ page }) => {
  const writes = await fixture(page);
  await page.goto('/systems');
  await page.getByRole('button', { name: '更新策略' }).click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByRole('radio', { name: '手动更新' })).toBeChecked();
  await modal.getByText('GitLab 推送').click();
  await modal.getByLabel('Secret Token').fill('synthetic-input-for-ui-only');
  await modal.getByText('定时检查').click();
  await modal.getByLabel('每日检查时间').fill('03:15');
  await modal.getByRole('combobox', { name: '执行设备' }).click();
  await page.getByTitle('开发设备 · 在线').click();
  await modal.getByRole('combobox', { name: '执行 CLI' }).click();
  await page.locator('.ant-select-item-option').filter({ hasText: 'Codex' }).click();
  await modal.getByRole('button', { name: '保存', exact: true }).click();
  await expect(modal).toHaveCount(0);
  expect(writes).toEqual([
    {
      trigger: 'DAILY',
      action: 'NOTIFY',
      time: '03:15',
      deviceId: 'pc',
      agentId: 'codex',
      revision: 2,
    },
  ]);
});
test('审核按受派标识加载差异，旧值删除可见，正文不执行标签', async ({ page }) => {
  await fixture(page);
  await page.goto('/reviews?review=review');
  await expect(page.locator('.ku-new mark')).toHaveText('门店价格');
  await page.getByRole('combobox', { name: '变更文件' }).press('ArrowDown');
  await page.getByTitle('删除 · remove.md').click();
  await expect(page.locator('.ku-comparison mark')).toHaveText('<b>已废弃</b>');
  await expect(page.locator('.ku-comparison b')).toHaveCount(0);
  await page.getByRole('tab', { name: '完整知识包' }).click();
  await expect(page.locator('.ku-comparison')).toHaveCount(0);
});
test('知识包状态加载失败可重试，空列表不派发任务', async ({ page }) => {
  const writes = await fixture(page);
  let attempts = 0;
  await page.route('**/api/v1/incremental/*/status', (route) =>
    route.fulfill(++attempts === 1 ? { status: 503, json: { message: '稍后重试' } } : { json: [] }),
  );
  await page.goto('/knowledge');
  await page.getByRole('button', { name: '更新知识' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: '重试' }).click();
  await expect(drawer.getByText('暂无可更新的知识包')).toBeVisible();
  await expect(drawer.getByRole('button', { name: '检查全部更新' })).toBeDisabled();
  expect(writes).toHaveLength(0);
});
test('全量校准单独确认，不更新其他知识包', async ({ page }) => {
  const writes = await fixture(page);
  await page.goto('/knowledge');
  await page.getByRole('button', { name: '更新知识' }).click();
  await page.getByRole('button', { name: '全量校准' }).click();
  await page.getByRole('button', { name: '开始校准' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: '工单' })).toHaveCount(1);
  expect(writes).toMatchObject([{ mode: 'CALIBRATE', packageId: '3' }]);
});
