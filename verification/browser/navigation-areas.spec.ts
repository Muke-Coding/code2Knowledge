/** 业务区域导航与唯一配置入口验收；合成会话仅验证界面，接口资源权限沿用后端门禁。 */
import { expect, test, type Page } from '@playwright/test';
import { permissionCatalog, type Session } from '@c2k/contracts';

/** @param page 隔离浏览器 @param limited 是否仅授予工单读取创建 @param allSettings 是否提供全部系统设置可见页 @returns 安装最小有效会话与空业务数据，禁止真实写入 */
async function fixture(page: Page, limited = false, allSettings = false): Promise<void> {
  const navigation: Session['navigation'] = [
    {
      path: '/workorders',
      title: '逆向工单',
      group: 'runtime',
      groupTitle: '生产工作台',
      groupOrder: 0,
      permission: 'analysis.read',
      visible: true,
    },
    {
      path: '/knowledge',
      title: '知识库',
      group: 'knowledge',
      groupTitle: '知识库',
      groupOrder: 1,
      permission: 'knowledge.read',
      visible: true,
    },
    {
      path: '/devices',
      title: '团队设备',
      group: 'resources',
      groupTitle: '资源配置',
      groupOrder: 2,
      permission: 'device.read',
      visible: true,
    },
    {
      path: '/roles',
      title: '角色管理',
      group: 'enterprise',
      groupTitle: '组织与权限',
      groupOrder: 3,
      permission: 'role.read',
      visible: true,
    },
    {
      path: '/members',
      title: '隐藏成员',
      group: 'enterprise',
      groupTitle: '组织与权限',
      groupOrder: 3,
      permission: 'member.read',
      visible: false,
    },
  ];
  if (allSettings) {
    navigation.find((item) => item.path === '/members')!.visible = true;
    for (const [path, title, permission] of [['/menus', '导航配置', 'menu.read']] as const)
      navigation.push({
        path,
        title,
        permission,
        group: 'enterprise',
        groupTitle: '组织与权限',
        groupOrder: 3,
        visible: true,
      });
  }
  navigation.push({
    path: '/analyses',
    title: '旧分析入口',
    group: 'runtime',
    groupTitle: '生产工作台',
    groupOrder: 0,
    permission: 'analysis.read',
    visible: false,
  });
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/auth/session')
      return route.fulfill({
        json: {
          id: 'fixture',
          username: 'operator',
          displayName: '操作员',
          tenantName: '合成企业',
          role: 'MEMBER',
          permissions: [
            'analysis.read',
            'analysis.create',
            ...(limited ? [] : ['device.read', 'role.read', 'knowledge.read']),
          ],
          navigation: limited ? navigation.slice(0, 1) : navigation,
        },
      });
    if (route.request().method() !== 'GET')
      return route.fulfill({
        status: 403,
        json: { code: 'FORBIDDEN', message: '合成验收禁止写入' },
      });
    if (path === '/api/v1/workorders' || path === '/api/v1/sources')
      return route.fulfill({ json: { items: [], total: 0, page: 1, pageSize: 20 } });
    if (path === '/api/v1/devices' || path === '/api/v1/systems')
      return route.fulfill({ json: [] });
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '合成身份未授权' } });
  });
}

for (const width of [380, 900, 1440]) {
  test(`双栏区域、配置与刷新 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 960 });
    await fixture(page);
    await page.goto('/workorders');
    const rail = page.getByLabel('业务区域', { exact: true });
    await expect(rail.getByRole('menuitem', { name: '设置', exact: true })).toBeVisible();
    await rail.getByRole('menuitem', { name: '设置', exact: true }).click();
    await expect(page).toHaveURL(/\/devices$/);
    await expect(page.getByRole('link', { name: '团队设备', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: '隐藏成员', exact: true })).toHaveCount(0);
    await page.reload();
    if (width === 380) await page.getByRole('button', { name: '展开导航', exact: true }).click();
    await expect(page.getByRole('link', { name: '团队设备', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '收起导航', exact: true }).click();
    await expect(page.locator('.sidebar')).toBeHidden();
    await page.getByRole('button', { name: '展开导航', exact: true }).click();
    await expect(page.getByRole('link', { name: '团队设备', exact: true })).toBeVisible();
    await page.screenshot({ path: `.local/navigation-areas-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test('工单只引用配置，无设置资格不显示设置，直接访问未授权页面拒绝', async ({ page }) => {
  await fixture(page, true);
  await page.goto('/workorders');
  await expect(
    page.getByLabel('业务区域').getByRole('menuitem', { name: '设置', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '新建工单', exact: true }).click();
  await expect(page.getByRole('button', { name: '检查运行时', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /接入设备|新增来源|管理系统/ })).toHaveCount(0);
  await expect(
    page.getByText('暂无可用来源，请联系管理员在设置的资源管理中登记或授权', { exact: true }),
  ).toBeVisible();
  await page.getByRole('combobox', { name: '执行设备', exact: true }).click();
  await expect(
    page.getByText('暂无可用设备，请联系管理员在设置的设备管理中接入', { exact: true }),
  ).toBeVisible();
  let deviceRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/v1/devices') deviceRequests++;
  });
  await page.goto('/devices');
  await expect(page).toHaveURL(/\/workorders$/);
  expect(deviceRequests).toBe(0);
  await expect(page.getByRole('button', { name: '接入设备', exact: true })).toHaveCount(0);
});

/** 隐藏只影响菜单；已授权的旧路由仍按同目录归属选中区域，不恢复重复入口。 */
test('隐藏兼容路由刷新仍保留区域及自定义目录名称', async ({ page }) => {
  await fixture(page);
  await page.goto('/analyses');
  await expect(
    page.getByLabel('业务区域').getByRole('menuitem', { name: '工作台', exact: true }),
  ).toHaveClass(/selected/);
  await expect(page.getByLabel('主导航').getByText('生产工作台', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '旧分析入口', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('link', { name: '逆向工单', exact: true })).toBeVisible();
});

/** 键盘可切换区域、收起导航和主题；深色使用相同权限过滤，不产生额外入口。 */
test('键盘与深色导航保持统一入口', async ({ page }) => {
  await fixture(page);
  await page.goto('/workorders');
  const settings = page.getByLabel('业务区域').getByRole('menuitem', { name: '设置', exact: true });
  await settings.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/devices$/);
  const collapse = page.getByRole('button', { name: '收起导航', exact: true });
  await collapse.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.sidebar')).toBeHidden();
  await page.getByRole('button', { name: '切换深色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: '展开导航', exact: true }).click();
  await expect(page.getByRole('link', { name: '团队设备', exact: true })).toBeVisible();
  await page.screenshot({ path: '.local/navigation-areas-dark.png', fullPage: true });
});

/** 系统设置平铺已授权可见页面；保留企业配置和原深链接。 */
test('设置平铺且单页权限不会暴露其他标签', async ({ page }) => {
  await fixture(page);
  await page.goto('/roles');
  const nav = page.getByLabel('主导航');
  await expect(nav.getByRole('link', { name: '角色管理', exact: true })).toHaveCount(1);
  await expect(nav.locator('.ant-menu-submenu')).toHaveCount(0);
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(nav.getByRole('link', { name: '隐藏成员', exact: true })).toHaveCount(0);
  await expect(page.locator('#workspace-main section').first()).toBeVisible();
  await page.goto('/members');
  await expect(page).toHaveURL(/members$/);
  await expect(page.getByRole('tab')).toHaveCount(0);
});

/** 原路由、刷新、历史和窄窗均沿用同一授权菜单集，无重复入口。 */
test('系统设置平铺菜单保留路由和配置排序', async ({ page }) => {
  await fixture(page, false, true);
  await page.goto('/roles');
  const nav = page.getByLabel('主导航');
  await expect(nav.getByRole('link')).toHaveText(['团队设备', '角色管理', '隐藏成员', '导航配置']);
  await expect(page.getByRole('tab')).toHaveCount(0);
  await nav.getByRole('link', { name: '导航配置', exact: true }).click();
  await expect(page).toHaveURL(/menus$/);
  await page.reload();
  await expect(nav.getByRole('link', { name: '导航配置', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await nav.getByRole('link', { name: '角色管理', exact: true }).click();
  await page.goBack();
  await expect(nav.getByRole('link', { name: '导航配置', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.setViewportSize({ width: 380, height: 620 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/system-settings-tabs-380.png', fullPage: true });
});

/** 登录名与姓名独立且按交集过滤；重置清空两项，操作标题和区域图标遵循对齐约定。 */
test('明确成员条件与导航标识', async ({ page }) => {
  await fixture(page, false, true);
  await page.route('**/api/v1/members', (route) =>
    route.fulfill({
      json: [
        { id: 'one', username: 'alice', displayName: '张三', role: 'MEMBER', enabled: true },
        { id: 'two', username: 'bob', displayName: 'alice', role: 'MEMBER', enabled: true },
      ],
    }),
  );
  await page.goto('/members');
  await page.getByRole('textbox', { name: '登录名', exact: true }).fill('alice');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('cell', { name: '张三', exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'bob', exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: '姓名', exact: true }).fill('alice');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('cell', { name: '张三', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'bob', exact: true })).toBeVisible();
  await expect(page.locator('.table-action-heading').first()).toHaveCSS('text-align', 'center');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', '/logo.svg');
  expect((await page.request.get('/logo.svg')).ok()).toBe(true);
  for (const item of await page.locator('.area-rail .ant-menu-item').all()) {
    const row = await item.boundingBox();
    const icon = await item.locator(':scope > .anticon').boundingBox();
    expect(row && icon && Math.abs(row.x + row.width / 2 - icon.x - icon.width / 2)).toBeLessThan(
      1,
    );
  }
});

/** 名称与说明分别匹配，不能因说明命中而当成角色名命中。 */
test('角色名称与说明独立筛选', async ({ page }) => {
  await fixture(page, false, true);
  await page.route('**/api/v1/permissions', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/roles', (route) =>
    route.fulfill({
      json: [
        {
          id: 'one',
          name: '操作员',
          description: '执行分析',
          builtIn: true,
          administrator: false,
          revision: 0,
          permissions: [],
        },
        {
          id: 'two',
          name: '审核员',
          description: '检查操作员成果',
          builtIn: true,
          administrator: false,
          revision: 0,
          permissions: [],
        },
      ],
    }),
  );
  await page.goto('/roles');
  await page.getByRole('textbox', { name: '角色名称', exact: true }).fill('操作员');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('cell', { name: '审核员 内置' })).toHaveCount(0);
  await expect(page.getByRole('cell', { name: '执行分析', exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: '角色说明', exact: true }).fill('不存在');
  await page.getByRole('button', { name: '搜索', exact: true }).click();
  await expect(page.getByRole('cell', { name: '执行分析', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '重置', exact: true }).click();
  await expect(page.getByRole('cell', { name: '检查操作员成果', exact: true })).toBeVisible();
});

/** 系统列表为唯一上层入口；选中、刷新及浏览器返回保持来源归属，失败不显示其他系统数据。 */
test('系统管理按父子层级浏览', async ({ page }) => {
  await fixture(page, false, true);
  await page.route('**/api/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        id: 'hierarchy',
        username: 'operator',
        displayName: '操作员',
        tenantName: '合成企业',
        role: 'MEMBER',
        permissions: ['catalog.read', 'source.read'],
        navigation: [
          {
            path: '/systems',
            title: '系统管理',
            group: 'resources',
            groupTitle: '资源管理',
            groupOrder: 0,
            permission: 'catalog.read',
            visible: true,
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/systems', (route) =>
    route.fulfill({
      json: [
        { id: 'product', name: '商品中心', description: '商品资料' },
        { id: 'trade', name: '交易中心', description: '交易业务' },
      ],
    }),
  );
  await page.route('**/api/v1/systems/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({
      json: { id, name: id === 'product' ? '商品中心' : '交易中心', description: '' },
    });
  });
  const requestedSystems: string[] = [];
  await page.route('**/api/v1/sources?*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('systemId') ?? '';
    requestedSystems.push(id);
    return route.fulfill({
      json: {
        items: [
          {
            id: 'source-' + id,
            name: id === 'product' ? '商品仓库' : '交易仓库',
            kind: 'REPOSITORY',
            locator: 'https://example.invalid/repo.git',
            branch: 'main',
            enabled: true,
            revision: 0,
            canAnalyze: false,
          },
        ],
        total: 1,
        page: 1,
      },
    });
  });
  await page.goto('/systems');
  await expect(page.getByRole('cell', { name: '商品资料', exact: true })).toBeVisible();
  expect(requestedSystems).toEqual([]);
  await page.getByRole('button', { name: '商品中心', exact: true }).click();
  await expect(page).toHaveURL(/system=product/);
  await expect(page.getByLabel('资源层级')).toContainText('商品中心');
  await expect(page.getByText('商品仓库', { exact: true })).toBeVisible();
  await expect(page.getByText('交易仓库', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '登记仓库', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('资源层级')).toContainText('商品中心');
  const switcher = page.getByRole('navigation', { name: '切换系统' });
  await switcher.getByRole('button', { name: '交易中心' }).click();
  await expect(page.getByText('交易仓库', { exact: true })).toBeVisible();
  await expect(page.getByText('商品仓库', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '系统列表', exact: true }).click();
  await expect(page).toHaveURL(/\/systems$/);
  await page.getByRole('button', { name: '交易中心', exact: true }).click();
  await expect(page.getByText('交易仓库', { exact: true })).toBeVisible();
  expect(requestedSystems.every((id) => ['product', 'trade'].includes(id))).toBe(true);
  await page.route('**/api/v1/sources?*', (route) =>
    route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '来源读取权限已撤销' } }),
  );
  await page.getByRole('button', { name: '刷新仓库', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('来源读取权限已撤销');
  await expect(page.getByText('交易仓库', { exact: true })).toHaveCount(0);
  await page.goBack();
  await expect(page.getByRole('cell', { name: '商品资料', exact: true })).toBeVisible();
});
/** 仅有知识阅读权时按知识授权选择系统，不能依赖目录读取或设备权限。 */
test('只读成员在窄屏知识页独立选择系统', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 380, height: 740 });
  const queries: string[] = [];
  await page.route('**/api/v1/knowledge/systems', (route) =>
    route.fulfill({ json: [{ id: 'trade', name: '交易中心', description: '' }] }),
  );
  await page.route('**/api/v1/knowledge?*', (route) => {
    queries.push(new URL(route.request().url()).searchParams.get('systemId') ?? '');
    return route.fulfill({ json: { items: [], page: 1, total: 0 } });
  });
  await page.goto('/knowledge');
  await page.locator('.workspace-scope').click();
  await page.locator('.ant-select-item-option').getByText('交易中心').click();
  await expect.poll(() => queries.at(-1)).toBe('trade');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '.local/knowledge-scope-380.png' });
});

/** 管理员以固定标识展示全部权限，改名不会恢复为可编辑动作集合。 */
test('内置管理员权限固定且不依赖角色名称', async ({ page }) => {
  await fixture(page, false, true);
  await page.route('**/api/v1/auth/session', (route) =>
    route.fulfill({
      json: {
        id: 'fixture',
        username: 'admin',
        displayName: '管理员',
        tenantName: '合成企业',
        role: 'ADMIN',
        permissions: ['role.read', 'role.update'],
        navigation: [
          {
            path: '/roles',
            title: '角色管理',
            group: 'enterprise',
            groupTitle: '组织与权限',
            groupOrder: 0,
            permission: 'role.read',
            visible: true,
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/permissions', (route) =>
    route.fulfill({
      json: permissionCatalog.permissions.map(({ code, name, description }) => ({
        code,
        name,
        description,
      })),
    }),
  );
  await page.route('**/api/v1/roles', (route) =>
    route.fulfill({
      json: [
        {
          id: 'renamed-admin',
          name: '企业维护员',
          description: '',
          builtIn: true,
          administrator: true,
          revision: 0,
          permissions: permissionCatalog.permissions.map((item) => item.code),
        },
      ],
    }),
  );
  await page.goto('/roles');
  const row = page.getByRole('row').filter({ hasText: '企业维护员' });
  await expect(row.getByText('全部权限', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: '编辑', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('角色名称', { exact: true })).toHaveValue('企业维护员');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByText('全部权限', { exact: true })).toBeVisible();
});
