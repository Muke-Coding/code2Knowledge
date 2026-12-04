/** 系统设置参考布局验收；隔离合成用户与部门，验证筛选、树展开、分页、失败恢复、弹窗及三种窗口，不调用模型。 */
import { test, expect, type Page } from '../platform-test.js';
import { memberAssignments, selectMemberAssignments } from '../member-fixture.js';
import { submitLogin } from '../platform-login.js';
import { parsePlatform } from '@c2k/contracts';
/** @param page 隔离浏览器 @returns 真实登录并展开系统设置；不注入会话 */
async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('登录名', { exact: true }).fill('admin');
  await page.getByLabel('密码', { exact: true }).fill('Test-Only-Password-2026');
  await submitLogin(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  const expand = page.getByRole('button', { name: '展开导航', exact: true });
  if (await expand.count()) await expand.click();
  const menu = page.getByRole('navigation', { name: '主导航' });
  const settings = menu.locator('.ant-menu-submenu-title').filter({ hasText: '系统设置' });
  if ((await settings.getAttribute('aria-expanded')) === 'false') await settings.click();
  await menu.getByRole('link', { name: '成员', exact: true }).click();
  await expect(page.getByRole('heading', { name: '成员', exact: true })).toBeVisible();
}
/** @param page 已登录页面 @param path 同源合成资源接口 @param data 明确的合成输入 @param method POST创建或PUT修改 @param expected 预期状态码 @returns 非204响应JSON；204返回null，不输出安全字段 */
async function write(
  page: Page,
  path: string,
  data: object,
  method = 'POST',
  expected = 201,
): Promise<unknown> {
  if (path === '/api/v1/members' && method === 'POST')
    data = { ...data, ...(await memberAssignments(page)) };
  const csrf = parsePlatform('Csrf', await (await page.request.get('/api/v1/auth/csrf')).json());
  const response = await page.request.fetch(path, {
    method,
    headers: { [csrf.headerName]: csrf.token },
    data,
  });
  expect(response.status()).toBe(expected);
  return expected === 204 ? null : response.json();
}
/** @param page 当前页面 @param name 合成截图名 @returns 验证稳定布局无页面溢出并截图，不包含密码输入 */
async function capture(page: Page, name: string): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true);
  await page.screenshot({
    path: `test-results/platform/settings-${name}.png`,
    fullPage: true,
    animations: 'disabled',
  });
}
test('设置用户页：部门树与未分配筛选、关键字状态、分页及错误恢复', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(page);
  const department = parsePlatform(
    'Department',
    await write(page, '/api/v1/departments', {
      name: '设置体验研发部',
      parentId: '',
      sortOrder: 30,
      enabled: true,
      revision: 0,
    }),
  );
  for (let i = 0; i < 12; i++) {
    const member = parsePlatform(
      'Member',
      await write(page, '/api/v1/members', {
        username: `settings-user-${String(i).padStart(2, '0')}`,
        displayName: `设置体验成员${i}`,
        password: 'Test-Only-Password-2026',
      }),
    );
    await write(
      page,
      `/api/v1/members/${member.id}/department`,
      { departmentId: i < 2 ? department.id : '', revision: 1 },
      'PUT',
      204,
    );
  }
  await page.getByRole('button', { name: '刷新成员', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '成员部门', exact: true })).toBeVisible();
  await page.getByLabel('搜索成员', { exact: true }).fill('settings-user-');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.locator('[data-row-key]')).toHaveCount(10);
  await expect(page.getByText('共 12 位成员', { exact: true })).toBeVisible();
  await page.locator('.ant-pagination-next').click();
  await expect(page.locator('[data-row-key]')).toHaveCount(2);
  await page
    .locator('.ant-form-item')
    .filter({ hasText: '所属部门' })
    .locator('.ant-select-selector')
    .click();
  await page
    .locator('.ant-select-dropdown:visible')
    .getByText(department.name, { exact: true })
    .click();
  await expect(page.getByText('共 2 位成员', { exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'settings-user-00' })).toBeVisible();
  await page
    .locator('.ant-form-item')
    .filter({ hasText: '所属部门' })
    .locator('.ant-select-selector')
    .click();
  await page
    .locator('.ant-select-dropdown:visible')
    .getByText('未分配部门', { exact: true })
    .click();
  await expect(page.getByText('共 10 位成员', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await page.getByLabel('搜索成员', { exact: true }).fill('不存在的设置用户');
  await page.getByLabel('搜索成员', { exact: true }).press('Enter');
  await expect(page.getByText('暂无匹配成员', { exact: true })).toBeVisible();
  await expect(page.locator('.ant-pagination')).toHaveCount(0);
  await page.getByRole('button', { name: '重置', exact: true }).click();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await capture(page, `members-${width}`);
    if (width === 380)
      expect(
        await page
          .locator('.settings-filter-fields .ant-form-item-control')
          .first()
          .evaluate((element) => element.getBoundingClientRect().width),
      ).toBeGreaterThan(240);
    await page.getByRole('button', { name: '添加成员', exact: true }).click();
    await expect(page.getByRole('button', { name: '创建成员', exact: true })).toBeInViewport();
    await capture(page, `member-dialog-${width}`);
    await page.getByRole('button', { name: '取消', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  await page.route('**/api/v1/departments/member-directory', (route) => route.abort());
  await page.getByRole('button', { name: '刷新成员', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('部门信息加载失败');
  await expect(page.locator('[data-row-key]')).toHaveCount(0);
  await page.unroute('**/api/v1/departments/member-directory');
  await page.getByRole('button', { name: '重新加载', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('[data-row-key]').first()).toBeVisible();
});
test('设置部门页：子级新增预选、搜索保留祖先、树展开和折叠', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: '部门管理', exact: true }).click();
  const parent = page.getByRole('row').filter({ hasText: '设置体验研发部' });
  await parent.getByRole('button', { name: '新增', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '新增部门', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('设置体验研发部', { exact: true })).toBeVisible();
  await page.getByLabel('部门名称', { exact: true }).fill('设置体验研发部子部门');
  await page.getByRole('button', { name: '保存部门', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('搜索部门', { exact: true }).fill('设置体验研发部子部门');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '设置体验研发部子部门' })).toBeVisible();
  await expect(page.getByRole('cell').getByText('设置体验研发部', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '折叠', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '设置体验研发部子部门' })).not.toBeVisible();
  await page.getByRole('button', { name: '展开', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '设置体验研发部子部门' })).toBeVisible();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await capture(page, `departments-${width}`);
  }
});
test('设置菜单页：目录层级、筛选、折叠以及只读路由与权限', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: '菜单管理', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '/members' })).toHaveCount(0);
  await expect(
    page.locator(
      '[data-row-key="/analyses"], [data-row-key="/tasks"], [data-row-key="/candidates"]',
    ),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: '展开', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '展开', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '/members' })).toBeVisible();
  await page.getByRole('button', { name: '折叠', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '/members' })).not.toBeVisible();
  await page.getByRole('button', { name: '展开', exact: true }).click();
  await page.getByLabel('搜索菜单', { exact: true }).fill('/members');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.locator('[data-row-key]')).toHaveCount(2);
  await page
    .getByRole('row')
    .filter({ hasText: '/members' })
    .getByRole('button', { name: '配置', exact: true })
    .click();
  await expect(page.getByLabel('路由地址', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('权限标识', { exact: true })).toBeDisabled();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await expect(page.getByRole('button', { name: '保存配置', exact: true })).toBeInViewport();
    await capture(page, `menu-dialog-${width}`);
  }
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await page.getByRole('button', { name: '展开', exact: true }).click();
  const resourceGroup = page.locator('[data-row-key="group:resources"]');
  await expect(resourceGroup).toBeVisible();
  await resourceGroup.getByRole('button', { name: '配置', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '配置目录', exact: true })).toBeVisible();
  await expect(page.getByLabel('目录排序', { exact: true })).toBeEnabled();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await expect(page.getByRole('button', { name: '保存目录', exact: true })).toBeInViewport();
    await capture(page, `menu-group-dialog-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '配置目录', exact: true })).not.toBeVisible();
  await capture(page, 'menus-1440');
});
test('设置角色页：全选清空、折叠、脏草稿关闭保护及键盘焦点', async ({ page }) => {
  await login(page);
  await page.getByRole('link', { name: '角色管理', exact: true }).click();
  await expect(page.getByRole('button', { name: '创建角色', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '创建角色', exact: true }).click();
  const all = page.getByRole('checkbox', { name: '全选权限', exact: true });
  await expect(all).toBeEnabled();
  await all.check();
  await expect(all).toBeChecked();
  await page.getByRole('button', { name: '折叠权限', exact: true }).click();
  await page.getByRole('button', { name: '展开权限', exact: true }).click();
  await all.uncheck();
  await expect(all).not.toBeChecked();
  await page.getByLabel('角色名称', { exact: true }).fill('尚未保存的设置角色');
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await expect(page.getByRole('button', { name: '保存角色', exact: true })).toBeInViewport();
    await capture(page, `role-dialog-${width}`);
  }
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '继续编辑', exact: true }).click();
  await expect(
    page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true }),
  ).not.toBeVisible();
  await expect(page.getByLabel('角色名称', { exact: true })).toHaveValue('尚未保存的设置角色');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '放弃未保存的修改？', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '放弃', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '创建角色', exact: true })).toBeFocused();
});

/** 成员创建必须显式选部门及角色，加载错误不能提交；成功后立即验证服务端两项关联。 */
test('新增成员必填部门与角色，失败可恢复且一次提交完成分配', async ({ page }) => {
  await login(page);
  const assignment = await memberAssignments(page);
  await page.getByRole('link', { name: '成员', exact: true }).click();
  await page.route('**/api/v1/departments', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.getByRole('button', { name: '添加成员', exact: true }).click();
  await expect(
    page.getByText('暂无可用部门，请先在部门管理中创建或启用部门', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: '创建成员', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await page.unroute('**/api/v1/departments');
  await page.route('**/api/v1/roles', (route) => route.abort());
  await page.getByRole('button', { name: '添加成员', exact: true }).click();
  await expect(page.getByRole('button', { name: '重新加载选项', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '创建成员', exact: true })).toBeDisabled();
  await page.unroute('**/api/v1/roles');
  await page.getByRole('button', { name: '重新加载选项', exact: true }).click();
  await expect(page.getByRole('button', { name: '创建成员', exact: true })).toBeEnabled();
  await page.getByLabel('登录名', { exact: true }).fill('required-member');
  await page.getByLabel('显示名称', { exact: true }).fill('完整创建验收成员');
  await page.getByLabel('初始密码', { exact: true }).fill('Test-Only-Password-2026');
  await page.getByRole('button', { name: '创建成员', exact: true }).click();
  await expect(page.getByText('请选择所属部门', { exact: true })).toBeVisible();
  await expect(page.getByText('请选择至少一个角色', { exact: true })).toBeVisible();
  await selectMemberAssignments(page);
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await page.screenshot({
      path: `test-results/platform/member-required-${width}.png`,
      fullPage: false,
      animations: 'disabled',
      mask: [page.getByLabel('初始密码', { exact: true })],
    });
  }
  await page.getByRole('button', { name: '创建成员', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const members = ((await (await page.request.get('/api/v1/members')).json()) as unknown[]).map(
    (row) => parsePlatform('Member', row),
  );
  const member = members.find((row) => row.username === 'required-member')!;
  expect(member).toBeTruthy();
  const roles = parsePlatform(
    'MemberRoles',
    await (await page.request.get(`/api/v1/members/${member.id}/roles`)).json(),
  );
  expect(roles.roleIds).toEqual(assignment.roleIds);
  const department = parsePlatform(
    'MemberDepartment',
    await (await page.request.get(`/api/v1/members/${member.id}/department`)).json(),
  );
  expect(department.departmentId).toBe(assignment.departmentId);
});

/** 页面面包屑提供可见定位；标题只供读屏，操作与提示仍可用；菜单首次进入和重置均折叠。 */
test('业务页移除可见大标题，菜单默认折叠且搜索重置可恢复', async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const path of [
    '/systems',
    '/sources',
    '/candidates',
    '/reviews',
    '/analyses',
    '/tasks',
    '/devices',
    '/members',
    '/roles',
    '/departments',
    '/menus',
    '/profile',
  ]) {
    await page.goto(path);
    await expect(page.locator('.page-heading h1')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: '当前位置' })).toBeVisible();
    await expect(page.locator('.page-heading h1')).toHaveCSS('clip-path', 'inset(50%)');
    const heading = await page.locator('.page-heading h1').boundingBox();
    expect(heading?.width).toBe(1);
    expect(heading?.height).toBe(1);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
  }
  await page.goto('/menus');
  await expect(page.getByRole('button', { name: '展开', exact: true })).toBeEnabled();
  await expect(page.locator('[data-row-key]')).toHaveCount(4);
  await page.getByLabel('搜索菜单', { exact: true }).fill('/members');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '/members' })).toBeVisible();
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: '/members' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '展开', exact: true })).toBeEnabled();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    await capture(page, `menus-folded-no-heading-${width}`);
  }
  await page.getByRole('button', { name: '切换深色', exact: true }).click();
  await capture(page, 'menus-folded-no-heading-dark-1440');
});
