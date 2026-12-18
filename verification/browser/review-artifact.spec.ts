/** 审核版本界面验收；实际React/AntDesign组件配合合成API，真实授权、对象和发布由Java集成测试覆盖。 */
import { expect, test, type Page } from '@playwright/test';
/** 测试捕获的审核写入，不含真实身份或凭证。 */
interface CapturedWrite {
  /** 同源固定审核接口。 */
  path: string;
  /** 发送给接口的合成输入。 */
  body: unknown;
}
/** 当前审核人合成标识，与受派对象明确匹配。 */
const actor = '11111111-1111-4111-8111-111111111111';
/** @param page 测试浏览器 @param state 待审或历史确认状态 @param allowed 是否允许审核决定 @param fail 是否模拟写冲突 @returns 可观察的真实提交请求；不使用本机会话 */
async function mount(
  page: Page,
  state = 'PENDING',
  allowed = true,
  fail = false,
): Promise<CapturedWrite[]> {
  const writes: CapturedWrite[] = [];
  let ready = false;
  let currentState = state;
  /** @returns 当前合成审核快照；仅供组件显示，不模拟服务端授权 */
  const review = () => ({
    id: 'review-fixture',
    candidateId: actor,
    name: '合成订单业务审核',
    digest: 'a'.repeat(64),
    submitterId: actor,
    reviewerId: actor,
    submitterName: '合成成员',
    reviewerName: '合成成员',
    method: 'SELF',
    state: currentState,
    revision: currentState === 'PENDING' ? 0 : 1,
    comment: '',
    createdAt: '2026-12-01T00:00:00Z',
    decidedAt: currentState === 'PENDING' ? '' : '2026-12-02T00:00:00Z',
    artifactReady: ready,
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/session')
      return route.fulfill({ status: 401, json: { code: 'UNAUTHENTICATED', message: '合成测试' } });
    if (path === '/api/v1/auth/csrf')
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (/\/(artifact|decide)$/.test(path)) {
      writes.push({ path, body: route.request().postDataJSON() });
      if (fail)
        return route.fulfill({
          status: 409,
          json: { code: 'CONFLICT', message: '审核版本已变化，请重新读取' },
        });
      currentState = route.request().postDataJSON().decision;
      ready = currentState === 'CONFIRMED';
      return route.fulfill({ json: review() });
    }
    if (path === '/api/v1/reviews')
      return route.fulfill({ json: { items: [review()], page: 1, total: 1 } });
    if (path.endsWith('/report'))
      return route.fulfill({
        json: {
          version: '1',
          digest: 'a'.repeat(64),
          mode: 'IMPORTED',
          skillVersion: '1.0.2',
          contractVersion: '2.0',
          assets: [],
        },
      });
    if (path === '/api/v1/reviews/review-fixture') return route.fulfill({ json: review() });
    return route.fulfill({ status: 404, json: { code: 'NOT_FOUND', message: '合成资源不存在' } });
  });
  await page.goto('/diagnostics');
  await page.evaluate(
    async ({ actor, allowed }) => {
      const path = '/src/features/reviews/ReviewsPage.tsx';
      const code = await (await fetch(path)).text();
      const reactPath = code.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
      const routerPath = code.match(/"([^"]*\/react-router-dom\.js\?[^"]*)"/)?.[1];
      if (!reactPath || !routerPath) throw new Error('Vite组件依赖不可用');
      const React = (await import(reactPath)).default;
      const ReactDOM = (
        await import(
          `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`
        )
      ).default;
      const { BrowserRouter } = await import(routerPath);
      const appearancePath = '/src/app/AppearanceProvider.tsx';
      const AppearanceProvider = (await import(appearancePath)).default;
      const Component = (await import(path)).default;
      document.getElementById('root')?.remove();
      history.replaceState(null, '', '/reviews?review=review-fixture&scope=HISTORY');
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
            React.createElement(Component, {
              session: {
                id: actor,
                permissions: allowed ? ['review.read', 'review.decide'] : ['review.read'],
              },
            }),
          ),
        ),
      );
    },
    { actor, allowed },
  );
  await expect(page.getByRole('button', { name: '审核详情', exact: true })).toBeVisible();
  return writes;
}

test('确认整包审核要求人工意见，成功刷新并关闭确认动作', async ({ page }) => {
  const writes = await mount(page);
  await page.getByRole('button', { name: '确认审核', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认本包全部业务条目' });
  await expect(dialog.getByRole('button', { name: '确认整包审核' })).toBeDisabled();
  await expect(dialog.getByText(/原始产物保留，代码核验状态不变/)).toBeVisible();
  await dialog.getByRole('textbox', { name: '审核意见' }).fill('已核实本包全部业务条目');
  await dialog.getByRole('button', { name: '确认整包审核' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('button', { name: '生成审核版本', exact: true })).toHaveCount(0);
  expect(writes).toEqual([
    {
      path: '/api/v1/reviews/review-fixture/decide',
      body: { revision: 0, decision: 'CONFIRMED', comment: '已核实本包全部业务条目' },
    },
  ]);
});
test('旧确认需显式生成审核版本，保留历史发布提示', async ({ page }) => {
  const writes = await mount(page, 'CONFIRMED');
  await page.getByRole('button', { name: '生成审核版本', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '生成历史审核版本' });
  await expect(dialog.getByText(/已发布内容保持原样/)).toBeVisible();
  await dialog.getByRole('textbox', { name: '审核意见' }).fill('明确确认历史整包业务内容');
  await dialog.getByRole('button', { name: '确认并生成审核版本' }).click();
  await expect(dialog).not.toBeVisible();
  expect(writes[0]?.path).toBe('/api/v1/reviews/review-fixture/artifact');
  await expect(page.getByRole('button', { name: '生成审核版本', exact: true })).toHaveCount(0);
});
test('权限缺失不展示确认或历史迁移动作', async ({ page }) => {
  const writes = await mount(page, 'CONFIRMED', false);
  await expect(page.getByRole('button', { name: '生成审核版本', exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);
});
test('冲突保留审核意见并阻止自动重放', async ({ page }) => {
  const writes = await mount(page, 'CONFIRMED', true, true);
  await page.getByRole('button', { name: '生成审核版本', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '生成历史审核版本' });
  await dialog.getByRole('textbox', { name: '审核意见' }).fill('保留人工确认意见');
  await dialog.getByRole('button', { name: '确认并生成审核版本' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: '审核版本已变化' })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: '审核意见' })).toHaveValue('保留人工确认意见');
  await expect(dialog.getByRole('button', { name: '确认并生成审核版本' })).toBeDisabled();
  expect(writes).toHaveLength(1);
});
for (const width of [380, 900, 1440]) {
  test(`整包审核确认在${width}px可读且不溢出`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    if (width === 900)
      await page.addInitScript(() => localStorage.setItem('c2k-appearance', 'dark'));
    await mount(page, 'CONFIRMED');
    await page.getByRole('button', { name: '生成审核版本', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '生成历史审核版本' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: '审核意见' })).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    await dialog.getByRole('textbox', { name: '审核意见' }).focus();
    await expect(dialog.getByRole('textbox', { name: '审核意见' })).toBeFocused();
    await page.screenshot({
      path: `.local/verification/review-artifact-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.getByRole('button', { name: '生成审核版本', exact: true })).toBeFocused();
  });
}
