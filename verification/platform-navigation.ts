/** 统一工作台导航的浏览器验收辅助；使用真实Ant Design菜单展开并进入已授权页面。 */
import { expect, type Page } from '@playwright/test';
/**
 * @param page 已登录隔离页面，不为空。
 * @param title 当前或历史页面名称，不为空。
 * @returns 通过同一侧栏的一级分组和二级菜单到达目标；不修改权限、菜单配置或组件状态。
 */
export async function navigateWorkspace(page: Page, title: string): Promise<void> {
  const legacy: Record<string, string> = {
    候选知识: '/candidates',
    知识成果: '/candidates',
    逆向任务: '/analyses',
    预检任务: '/tasks',
    检查记录: '/tasks',
  };
  const menu = page.getByRole('navigation', { name: '主导航' });
  await expect(menu).toBeVisible();
  if (legacy[title]) {
    await page.goto(legacy[title]!);
    await expect(menu).toBeVisible();
    return;
  }
  const labels: Record<string, string> = {
    来源管理: '系统与来源',
    系统目录: '系统与来源',
    代码与资料: '系统与来源',
    候选审核: '待我审核',
    逆向任务: '逆向工单',
  };
  let target = labels[title] ?? title;
  const group = ['系统与来源', '设备管理'].includes(target)
    ? '资源管理'
    : target === '待我审核' || target === '逆向工单'
      ? '工作台'
      : target === '知识库'
        ? '知识库'
        : '系统设置';
  if (await page.getByRole('button', { name: '展开导航', exact: true }).count())
    await page.getByRole('button', { name: '展开导航', exact: true }).click();
  if (group !== '知识库') {
    const parent = menu.locator('.ant-menu-submenu-title').filter({ hasText: group });
    // 侧栏从图标态展开时AntD会恢复openKeys；等待状态收敛，避免点击与恢复逻辑相互覆盖。
    await expect(async () => {
      if ((await parent.getAttribute('aria-expanded')) === 'false') await parent.click();
      await expect(parent).toHaveAttribute('aria-expanded', 'true', { timeout: 500 });
    }).toPass({ timeout: 5000 });
  }
  if (
    ['来源管理', '代码与资料'].includes(title) &&
    !(await menu.getByRole('link', { name: target, exact: true }).count())
  )
    target = '代码与资料';
  const link = menu.getByRole('link', { name: target, exact: true });
  const href = await link.getAttribute('href');
  await link.click();
  if (href) await expect(page).toHaveURL(new URL(href, page.url()).toString());
}
