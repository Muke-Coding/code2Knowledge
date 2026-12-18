/** 删除确认的布局与交互验收；仅挂载真实组件和合成回调，不删除业务数据。 */
import { expect, test, type Page } from '@playwright/test';

/** @param page 同源浏览器 @param allowed 当前删除动作资格 @returns 挂载位于右边缘的真实删除按钮及请求计数 */
async function mount(page: Page, allowed = true): Promise<void> {
  await page.goto('/diagnostics');
  await page.evaluate(async (allowed) => {
    const source = await (await fetch('/src/shared/ui/DeleteAction.tsx')).text();
    const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
    if (!reactPath) throw new Error('缺少React入口');
    const React = (await import(reactPath)).default;
    const ReactDOM = (
      await import(
        `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`
      )
    ).default;
    const componentPath = '/src/shared/ui/DeleteAction.tsx';
    const DeleteAction = (await import(componentPath)).default;
    const themePath = '/src/app/AppearanceProvider.tsx';
    const Theme = (await import(themePath)).default;
    const old = document.getElementById('root');
    if (old) old.hidden = true;
    const root = document.createElement('div');
    root.id = 'delete-fixture';
    root.style.cssText = 'display:flex;justify-content:flex-end;padding:24px;';
    root.dataset.calls = '0';
    document.body.append(root);
    ReactDOM.createRoot(root).render(
      React.createElement(
        Theme,
        null,
        React.createElement(DeleteAction, {
          allowed,
          name: 'LoopForge 产品与协作工作台逆向 / ' + '超长对象名称'.repeat(18),
          description:
            '删除后不可恢复；存在运行中任务、待审核或已发布引用时会拒绝删除。历史执行和审核记录保留追溯。',
          /** @returns 记录合成提交并模拟可恢复失败，不发送网络请求 */
          onDelete: async () => {
            root.dataset.calls = String(Number(root.dataset.calls) + 1);
            await new Promise((resolve) => setTimeout(resolve, 100));
            throw new Error('合成删除失败');
          },
          /** 成功回调不应在失败场景调用。 */
          onDeleted: () => {
            root.dataset.success = 'true';
          },
          /** @param message 合成失败信息，供断言失败后仍能重试 */
          onError: (message: string) => {
            root.dataset.error = message;
          },
        }),
      ),
    );
  }, allowed);
}

for (const width of [1440, 900, 380]) {
  test(`删除确认长名称与取消 ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 760 });
    await mount(page);
    await page
      .locator('#delete-fixture')
      .getByRole('button', { name: '删除', exact: true })
      .click();
    const popup = page.locator('.delete-confirm');
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('确认删除？');
    await expect
      .poll(() =>
        popup.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return (
            rect.left >= 0 && rect.right <= innerWidth && element.scrollWidth <= element.clientWidth
          );
        }),
      )
      .toBe(true);
    await expect
      .poll(() => popup.evaluate((element) => getComputedStyle(element).opacity))
      .toBe('1');
    await page.screenshot({ path: `.local/delete-confirm-${width}.png`, fullPage: true });
    await popup.getByRole('button', { name: '取消', exact: true }).click();
    await expect(popup).toBeHidden();
    await expect(page.locator('#delete-fixture')).toHaveAttribute('data-calls', '0');
    await expect(page.locator('#delete-fixture button')).toBeFocused();
  });
}

test('删除确认失败可重试且无权限不显示', async ({ page }) => {
  await mount(page);
  await page.locator('#delete-fixture button').click();
  await page
    .locator('.delete-confirm')
    .getByRole('button', { name: '删除', exact: true })
    .dblclick();
  await expect(page.locator('#delete-fixture')).toHaveAttribute('data-calls', '1');
  await expect(page.locator('#delete-fixture')).toHaveAttribute(
    'data-error',
    '响应格式不正确，请刷新后重试',
  );
  await expect(page.locator('#delete-fixture')).not.toHaveAttribute('data-success');
  await page.locator('#delete-fixture button').click();
  await page.locator('.delete-confirm').getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.locator('#delete-fixture')).toHaveAttribute('data-calls', '2');
  await mount(page, false);
  await expect(page.locator('#delete-fixture button')).toHaveCount(0);
});
