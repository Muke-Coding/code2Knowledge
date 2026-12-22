/** Mainbot 交互验收；合成 API 验证显式发送、不可变确认、刷新、权限撤销与响应式布局，不冒充真实模型验收。 */
import { expect, test, type Page } from '@playwright/test';
import type { MainbotSession, MainbotAction } from '@c2k/contracts';

/** 合成场景的计数和状态控制，供断言无隐式写入及重复操作。 */
interface PostedIntent {
  /** 浏览器生成的幂等键。 */
  id: string;
  /** 用户意图；创建会话时可缺省。 */
  content?: string;
}

/** 合成场景计数器。 */
interface Fixture {
  /** 是否允许手动启动工单，验证动作权限隐藏。 */
  canStart: boolean;
  /** 创建会话数。 */
  creates: number;
  /** 用户消息数。 */
  sends: number;
  /** 已确认业务操作数。 */
  confirms: number;
  /** 当前可恢复的会话。 */
  value: MainbotSession;
  /** 撤权后所有会话读取拒绝。 */
  revoked: boolean;
  /** 模拟服务端菜单配置，不在前端补权限。 */
  homeVisible: boolean;
  /** 服务端是否授予首页路由。 */
  homeAllowed: boolean;
  /** 菜单配置返回的名称。 */
  homeTitle: string;
}

/** @returns 固定不可变创建草稿方案，不使用真实企业资源 */
function proposal(): MainbotAction {
  return {
    id: 'action-1',
    toolName: 'create_workorders',
    title: '创建工单草稿',
    status: 'PENDING',
    createdAt: '2026-12-17T02:00:00Z',
    result: {},
    error: '',
    arguments: {
      workorders: [
        {
          name: '商品中心逆向',
          scope: '商品建档、类目与上下架流程',
          product: 'retail',
          domain: 'product',
          sources: [
            {
              sourceId: 'repository-1',
              alias: 'product',
              revision: 1,
              branch: 'main',
              paths: ['src/'],
            },
          ],
          documentsChoice: 'NONE',
        },
      ],
    },
  };
}

/** @param page 独立浏览器页面 @param ready 是否直接展示待确认会话 @returns 内存场景控制器；全部业务写入仅更新合成对象 */
async function fixture(page: Page, ready = false): Promise<Fixture> {
  const state: Fixture = {
    canStart: true,
    creates: 0,
    sends: 0,
    confirms: 0,
    revoked: false,
    homeVisible: true,
    homeAllowed: true,
    homeTitle: '首页',
    value: {
      id: '11111111-1111-4111-8111-111111111111',
      title: '供应链系统知识建设',
      systemId: 'system-1',
      deviceId: 'device-1',
      agentId: 'codex',
      state: 'IDLE',
      error: '',
      updatedAt: '2026-12-17T02:00:00Z',
      messages: ready
        ? [
            {
              id: 'message-1',
              role: 'user',
              kind: 'message',
              content: '按业务域分析供应链系统',
              createdAt: '2026-12-17T02:00:00Z',
              state: 'done',
              toolName: '',
              toolCallId: '',
            },
            {
              id: 'message-2',
              role: 'assistant',
              kind: 'message',
              content: '建议先分析 **商品中心**，检查商品建档和上下架流程。',
              createdAt: '2026-12-17T02:00:01Z',
              state: 'done',
              toolName: '',
              toolCallId: '',
            },
          ]
        : [],
      actions: ready ? [proposal()] : [],
    },
  };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path === '/api/v1/auth/session')
      return route.fulfill({
        json: {
          id: 'member',
          username: 'operator',
          displayName: '操作员',
          tenantName: '合成企业',
          role: 'MEMBER',
          permissions: [
            'mainbot.use',
            ...(state.canStart ? ['analysis.create'] : []),
            'analysis.read',
            'source.analyze',
            'device.read',
          ],
          navigation: [
            {
              path: '/home',
              title: state.homeTitle,
              group: 'runtime',
              groupTitle: '工作台',
              groupOrder: 0,
              permission: 'mainbot.use',
              visible: true,
            },
            {
              path: '/workorders',
              title: '逆向工单',
              group: 'runtime',
              groupTitle: '工作台',
              groupOrder: 0,
              permission: 'analysis.read',
              visible: true,
            },
          ]
            .filter((item) => state.homeAllowed || item.path !== '/home')
            .map((item) => ({
              ...item,
              visible: item.path === '/home' ? state.homeVisible : item.visible,
            })),
        },
      });
    if (path === '/api/v1/auth/csrf')
      return route.fulfill({ json: { headerName: 'X-CSRF-TOKEN', token: 'synthetic-only' } });
    if (path === '/api/v1/workorders/order-1')
      return route.fulfill({
        json: {
          id: 'order-1',
          revision: 0,
          definition: {
            name: '商品中心逆向',
            scope: '商品建档、类目与上下架流程',
            product: 'retail',
            domain: 'product',
            sources: [],
            documentsChoice: 'NONE',
            deviceId: 'device-1',
            agentId: 'codex',
            requestId: null,
          },
          currentTaskId: '',
          executionIds: [],
          state: 'DRAFT',
          publicationState: 'NONE',
          createdAt: '2026-12-17T02:00:00Z',
          updatedAt: '2026-12-17T02:00:00Z',
        },
      });
    if (path === '/api/v1/workorders')
      return route.fulfill({ json: { items: [], total: 0, page: 1 } });
    if (path === '/api/v1/mainbot/systems')
      return route.fulfill({ json: [{ id: 'system-1', name: '供应链系统', description: '' }] });
    if (path === '/api/v1/devices')
      return route.fulfill({
        json: [
          {
            id: 'device-1',
            name: '研发设备',
            os: 'darwin',
            arch: 'arm64',
            version: '1',
            status: 'ONLINE',
            lastSeen: '2026-12-17T02:00:00Z',
          },
        ],
      });
    if (path === '/api/v1/devices/device-1/runtimes')
      return route.fulfill({
        json: {
          scannedAt: '2026-12-17T02:00:00Z',
          agents: JSON.stringify([{ id: 'codex', state: 'FOUND', version: '1.0' }]),
        },
      });
    if (path.startsWith('/api/v1/mainbot/') && state.revoked)
      return route.fulfill({
        status: 404,
        json: { code: 'NOT_FOUND', message: '会话不存在或无权限' },
      });
    if (path === '/api/v1/mainbot/sessions' && request.method() === 'GET')
      return route.fulfill({ json: state.value.messages.length ? [state.value] : [] });
    if (path === '/api/v1/mainbot/sessions' && request.method() === 'POST') {
      const value = request.postDataJSON() as PostedIntent;
      state.creates++;
      state.value.id = value.id;
      return route.fulfill({ json: state.value });
    }
    if (path.endsWith('/messages')) {
      const message = request.postDataJSON() as PostedIntent;
      state.sends++;
      state.value.messages.push({
        id: message.id,
        role: 'user',
        kind: 'message',
        content: message.content ?? '',
        createdAt: '2026-12-17T02:00:00Z',
        state: 'done',
        toolName: '',
        toolCallId: '',
      });
      state.value.messages.push({
        id: `reply-${state.sends}`,
        role: 'assistant',
        kind: 'message',
        content: '建议先分析 **商品中心**，检查商品建档和上下架流程。',
        createdAt: '2026-12-17T02:00:01Z',
        state: 'done',
        toolName: '',
        toolCallId: '',
      });
      state.value.actions = [proposal()];
      return route.fulfill({ json: state.value });
    }
    if (path.endsWith('/confirm')) {
      state.confirms++;
      await new Promise((resolve) => setTimeout(resolve, 150));
      state.value.actions[0]!.status = 'SUCCEEDED';
      state.value.actions[0]!.result = {
        items: [{ id: 'order-1', definition: { name: '商品中心逆向' }, state: 'DRAFT' }],
      };
      return route.fulfill({ json: state.value });
    }
    if (path.endsWith('/reject')) {
      state.value.actions[0]!.status = 'REJECTED';
      return route.fulfill({ json: state.value });
    }
    if (path.startsWith('/api/v1/mainbot/sessions/')) return route.fulfill({ json: state.value });
    return route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '合成场景未授权' } });
  });
  return state;
}

test('诊断失败的 CLI 显示原因且不能自动选中', async ({ page }) => {
  await fixture(page);
  await page.route('**/api/v1/devices/device-1/runtimes', (route) =>
    route.fulfill({
      json: {
        scannedAt: '2026-12-17T02:00:00Z',
        agents: JSON.stringify([
          { id: 'claude', state: 'UNAVAILABLE', version: '', diagnostic: 'ACL' },
          { id: 'codex', state: 'FOUND', version: '0.162.1', diagnostic: 'READY' },
        ]),
      },
    }),
  );
  await page.goto('/home');
  const selector = page.getByRole('combobox', { name: '执行 CLI' });
  await expect(
    page.locator('.ant-select-selection-item').filter({ hasText: 'Codex' }),
  ).toBeVisible();
  await selector.click({ force: true });
  await expect(
    page
      .locator('.ant-select-item-option-disabled')
      .filter({ hasText: 'Windows 配置权限检查失败' }),
  ).toBeVisible();
});
/** @param page 会话页面 @returns 显式打开汇总并检查方案，不触发写入。 */
async function openWorkorderPlan(page: Page) {
  await page.locator('.mainbot-workorders-summary').click();
  const view = page.getByRole('button', { name: '查看整组方案', exact: true });
  if (await view.count()) await view.first().click();
  else await page.locator('.mainbot-workorders-drawer .ant-table-row-expand-icon').first().click();
}

for (const width of [380, 900, 1440]) {
  test(`首页显式发送、确认与刷新 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 380 ? 740 : 960 });
    const state = await fixture(page);
    await page.goto('/home');
    await expect(
      page
        .getByRole('complementary', { name: '业务区域' })
        .getByRole('menuitem', { name: '首页', exact: true }),
    ).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Code2Knowledge' })).toBeVisible();
    await page.getByRole('button', { name: /分析系统$/ }).click();
    const composerInput = page.getByRole('textbox', { name: '发送给 Mainbot 的消息' });
    await expect(composerInput).toBeFocused();
    await expect(composerInput).toHaveCSS('box-shadow', 'none');
    await expect(composerInput).toHaveCSS('outline-style', 'none');
    expect(state.creates).toBe(0);
    expect(state.sends).toBe(0);
    await expect(page.locator('.mainbot-cli-picker')).toContainText('Codex');
    await page.screenshot({
      path: `.local/mainbot-home-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('button', { name: '发送消息', exact: true }).click();
    await openWorkorderPlan(page);
    await expect(page.getByRole('region', { name: '操作卡片', exact: true })).toBeVisible();
    expect(state.creates).toBe(1);
    expect(state.sends).toBe(1);
    expect(state.confirms).toBe(0);
    await expect(
      page.getByRole('button', { name: '创建整组 1 个草稿', exact: true }),
    ).toBeVisible();
    const layout = await page.evaluate(() => {
      const header = document.querySelector('.mainbot-toolbar')!.getBoundingClientRect();
      const composer = document.querySelector('.mainbot-compose-area')!.getBoundingClientRect();
      const messages = document.querySelector('.mainbot-messages')!.getBoundingClientRect();
      return {
        header: header.height,
        bottom: innerHeight - composer.bottom,
        messages: messages.height,
        overflow: document.documentElement.scrollHeight > innerHeight + 1,
      };
    });
    expect(layout.header).toBeLessThan(width === 1440 ? 65 : 100);
    expect(layout.bottom).toBeGreaterThanOrEqual(0);
    expect(layout.bottom).toBeLessThanOrEqual(10);
    expect(layout.messages).toBeGreaterThan(width === 380 ? 300 : 550);
    expect(layout.overflow).toBe(false);

    await page.screenshot({
      path: `.local/mainbot-proposal-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.reload();
    await openWorkorderPlan(page);
    const panel = page.getByRole('region', { name: '操作卡片', exact: true });
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: '创建整组 1 个草稿', exact: true }).click();
    const dialog = page
      .getByRole('dialog')
      .filter({ has: page.getByText('确认创建工单草稿', { exact: true }) })
      .last();
    await expect(dialog.getByText('商品中心逆向', { exact: true })).toBeVisible();
    expect(state.confirms).toBe(0);
    await dialog.getByRole('button', { name: '确认创建工单草稿', exact: true }).click();
    await expect(
      page.locator('.mainbot-workorders-drawer').getByText('商品中心逆向', { exact: true }).first(),
    ).toBeVisible();
    await expect.poll(() => state.confirms).toBe(1);
    await expect(
      page.locator('.mainbot-workorders-drawer').getByRole('link', { name: '查看', exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: `.local/mainbot-result-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
}

test('权限撤销销毁对话和确认单，不保留已加载内容', async ({ page }) => {
  const state = await fixture(page, true);
  await page.goto(`/home?session=${state.value.id}`);
  await openWorkorderPlan(page);
  await expect(page.getByRole('region', { name: '操作卡片', exact: true })).toBeVisible();
  state.revoked = true;
  await expect(page.getByRole('alert')).toContainText('会话不存在或无权限');
  await expect(page.getByRole('region', { name: '操作卡片', exact: true })).toHaveCount(0);
  await expect(page.getByText('建议先分析', { exact: false })).toHaveCount(0);
  expect(state.confirms).toBe(0);
});

test('历史会话恢复内联方案，明细可收起', async ({ page }) => {
  const state = await fixture(page, true);
  await page.goto('/home');
  await page
    .getByRole('navigation', { name: '会话导航' })
    .getByRole('link', { name: state.value.title })
    .click();
  await expect(page).toHaveURL(new RegExp(`session=${state.value.id}`));
  await openWorkorderPlan(page);
  await expect(page.getByRole('region', { name: '操作卡片', exact: true })).toBeVisible();
  await page.locator('.mainbot-workorders-drawer .ant-table-row-expand-icon').last().click();
  await expect(page.getByText('商品建档、类目与上下架流程', { exact: true }).first()).toBeVisible();
  await page.locator('.mainbot-workorders-drawer .ant-table-row-expand-icon').last().click();
  await page
    .locator('.mainbot-workorders-drawer')
    .getByRole('button', { name: '关闭', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('模型 Markdown 不执行 HTML、脚本链接或远程图片，暗色布局可读', async ({ page }) => {
  const state = await fixture(page, true);
  state.value.actions = [];
  state.value.messages[1]!.content =
    '# 商品规则\n<img src="https://invalid.example/track" onerror="alert(1)">\n[危险](javascript:alert(1))\n![外部图](https://invalid.example/track.png)\n\n**引用**：规则 R-001';
  await page.addInitScript(() => localStorage.setItem('c2k-appearance', 'dark'));
  const external: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('invalid.example')) external.push(request.url());
  });
  await page.goto(`/home?session=${state.value.id}`);
  await expect(page.getByText('规则 R-001', { exact: false })).toBeVisible();
  await expect(page.locator('.mainbot-markdown a[href^="javascript:"]')).toHaveCount(0);
  await expect(page.locator('.mainbot-markdown img')).toHaveCount(0);
  expect(external).toEqual([]);
  await page.screenshot({
    path: '.local/mainbot-dark.png',
    fullPage: true,
    animations: 'disabled',
  });
});

/** 同一轮工具开始和结束事件共享调用标识；即使模型轮次结束也不能把失败或未完成工具改成成功。 */
test('工具调用按轮次合并，失败保持失败且未完成保持执行中', async ({ page }) => {
  const state = await fixture(page, true);
  state.value.actions = [];
  state.value.messages.push(
    {
      id: 'tool-start',
      role: 'tool',
      kind: 'tool',
      toolName: 'inspect_repository',
      toolCallId: 'call-1',
      content: '',
      state: 'running',
      createdAt: '2026-12-17T02:00:02Z',
    },
    {
      id: 'tool-error',
      role: 'tool',
      kind: 'tool',
      toolName: 'inspect_repository',
      toolCallId: 'call-1',
      content: '',
      state: 'error',
      createdAt: '2026-12-17T02:00:03Z',
    },
    {
      id: 'tool-wait',
      role: 'tool',
      kind: 'tool',
      toolName: 'search_repository',
      toolCallId: 'call-2',
      content: '',
      state: 'running',
      createdAt: '2026-12-17T02:00:04Z',
    },
  );
  await page.goto(`/home?session=${state.value.id}`);
  const tools = page.locator('.mainbot-tool-button');
  await expect(tools).toHaveCount(2);
  await expect(tools.filter({ hasText: '检查仓库' })).toContainText('失败');
  await expect(tools.filter({ hasText: '搜索仓库' })).toContainText('执行中');
  state.value.messages.push(
    {
      id: 'next-turn',
      role: 'user',
      kind: 'message',
      toolName: '',
      toolCallId: '',
      content: '再试一次',
      state: 'done',
      createdAt: '2026-12-17T02:00:05Z',
    },
    {
      id: 'tool-next',
      role: 'tool',
      kind: 'tool',
      toolName: 'inspect_repository',
      toolCallId: 'call-1',
      content: '',
      state: 'done',
      createdAt: '2026-12-17T02:00:06Z',
    },
  );
  await page.getByText('已完成 1 项操作', { exact: true }).click();
  await expect(tools).toHaveCount(3);
  await expect(tools.filter({ hasText: '检查仓库' }).first()).toContainText('失败');
  await expect(tools.filter({ hasText: '检查仓库' }).last()).toContainText('已完成');
});

test('首页沿用自定义名称，隐藏后不恢复一级入口', async ({ page }) => {
  const state = await fixture(page);
  state.homeTitle = '智能首页';
  await page.goto('/home');
  const rail = page.getByRole('complementary', { name: '业务区域' });
  await expect(rail.getByRole('menuitem', { name: '智能首页', exact: true })).toHaveClass(
    /ant-menu-item-selected/,
  );
  state.homeVisible = false;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Code2Knowledge', exact: true })).toBeVisible();
  await expect(rail.getByRole('menuitem', { name: '智能首页', exact: true })).toHaveCount(0);
});

test('无首页权限不展示首页或会话侧栏', async ({ page }) => {
  const state = await fixture(page);
  state.homeAllowed = false;
  await page.goto('/home');
  await expect(
    page
      .getByRole('complementary', { name: '业务区域' })
      .getByRole('menuitem', { name: '工作台', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('menuitem', { name: '首页', exact: true })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: '会话导航' })).toHaveCount(0);
});

test('侧栏新建对话清空未发送输入且不创建草稿', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/home');
  await page.getByRole('textbox', { name: '发送给 Mainbot 的消息' }).fill('尚未发送');
  await page.getByRole('button', { name: '新建对话', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '发送给 Mainbot 的消息' })).toHaveValue('');
  expect(state.creates).toBe(0);
});

/** 普通对话不依赖业务系统，创建请求明确空上下文且仍要求设备与CLI。 */
test('不选择系统也可发送普通对话并刷新恢复', async ({ page }) => {
  const state = await fixture(page);
  await page.route('**/api/v1/mainbot/systems', (route) => route.fulfill({ json: [] }));
  await page.goto('/home');
  await expect(page.locator('.mainbot-cli-picker')).toContainText('Codex');
  await page.getByRole('textbox', { name: '发送给 Mainbot 的消息' }).fill('你是谁');
  const created = page.waitForRequest(
    (request) => request.url().endsWith('/mainbot/sessions') && request.method() === 'POST',
  );
  await page.route('**/api/v1/mainbot/sessions', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const input = route.request().postDataJSON() as {
      /** 新会话幂等标识。 */
      id: string;
      /** 空字符串明确不选择系统。 */
      systemId: string;
    };
    state.creates++;
    state.value.id = input.id;
    state.value.systemId = input.systemId;
    return route.fulfill({ json: state.value });
  });
  await page.getByRole('button', { name: '发送消息', exact: true }).click();
  expect((await created).postDataJSON()).toMatchObject({
    systemId: '',
    deviceId: 'device-1',
    agentId: 'codex',
  });
  await expect(page.getByText('普通对话', { exact: true })).toBeVisible();
  expect(state.sends).toBe(1);
  await page.reload();
  await expect(page.getByText('普通对话', { exact: true })).toBeVisible();
  expect(state.creates).toBe(1);
});

/** 同一轮正文跨思考/工具事件继续显示，去掉握手提示与重复传输事件，不吞掉合法重复文字。 */
test('回复连续显示且重放不重复，展开结果不挤压对话', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const state = await fixture(page, true);
  state.value.actions = [];
  const base = state.value.messages[1]!;
  state.value.messages.splice(1, 0, { ...base, id: 'ready', content: 'ACP 会话已就绪' });
  state.value.messages.push(
    { ...base, id: 'thought', kind: 'thinking', content: '正在检查系统仓库。' },
    {
      ...base,
      id: 'tool',
      role: 'tool',
      kind: 'tool',
      toolName: 'list_workorders',
      toolCallId: 'orders',
      content: JSON.stringify({ data: { items: [], page: 1 } }),
    },
    { ...base, id: 'reply-end', content: '下一步检查仓库边界。' },
    { ...base, id: 'reply-end', content: '下一步检查仓库边界。' },
  );
  await page.goto(`/home?session=${state.value.id}`);
  const panel = page.getByRole('region', { name: '工具结果' });
  await page.getByText('已完成 1 项操作', { exact: true }).click();
  await panel.getByRole('button').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(panel).toBeVisible();
  await expect(page.getByText('ACP 会话已就绪', { exact: true })).toHaveCount(0);
  await expect(
    page.locator('.mainbot-message-name:visible').filter({ hasText: 'Mainbot' }),
  ).toHaveCount(1);
  await expect(
    page
      .locator('.mainbot-message-assistant .mainbot-markdown')
      .filter({ hasText: '下一步检查仓库边界。' }),
  ).toHaveCount(1);
  const conversation = page.locator('.mainbot-conversation');
  const openedWidth = (await conversation.boundingBox())!.width;
  await panel.getByRole('button').click();
  expect((await conversation.boundingBox())!.width).toBe(openedWidth);
  await page.screenshot({
    path: '.local/mainbot-conversation-refined.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.reload();
  await expect(
    page
      .locator('.mainbot-message-assistant .mainbot-markdown')
      .filter({ hasText: '下一步检查仓库边界。' }),
  ).toHaveCount(1);
});

/** 拖拽、键盘与刷新保持相同侧栏宽度，其他区域和窄窗不受影响。 */
test('历史会话栏可拖拽及键盘调整并持久化', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const state = await fixture(page, true);
  state.value.actions = [];
  await page.goto(`/home?session=${state.value.id}`);
  await expect(page.locator('.mainbot-brand')).toHaveCount(0);
  await expect(page.locator('.mainbot-history-link')).toHaveCSS('font-size', '14px');
  const handle = page.getByRole('separator', { name: '调整历史会话栏宽度' });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 85, box.y + 100, { steps: 5 });
  await page.mouse.up();
  const width = Number(await handle.getAttribute('aria-valuenow'));
  expect(width).toBeGreaterThan(280);
  await page.reload();
  await expect(handle).toHaveAttribute('aria-valuenow', String(width));
  await handle.focus();
  await page.keyboard.press('End');
  await expect(handle).toHaveAttribute('aria-valuenow', '420');
  await page.keyboard.press('Home');
  await expect(handle).toHaveAttribute('aria-valuenow', '180');
  await page.keyboard.press('ArrowRight');
  await expect(handle).toHaveAttribute('aria-valuenow', '196');
  await handle.blur();
  await page.screenshot({
    path: '.local/mainbot-sidebar-refined.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 380, height: 740 });
  await expect(handle).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

/** 抽屉只展示当前业务结果，不混入历史切换器、传输元数据或内部标识。 */
test('设备结果仅显示业务表格，窄屏无横向溢出', async ({ page }) => {
  const state = await fixture(page, true);
  state.value.actions = [];
  const base = state.value.messages[1]!;
  state.value.messages.push({
    ...base,
    id: 'devices-result',
    role: 'tool',
    kind: 'tool',
    toolName: 'list_devices',
    toolCallId: 'devices',
    content: JSON.stringify({
      data: {
        items: [
          {
            id: 'private-device-id',
            name: '研发设备',
            os: 'macOS',
            status: 'ONLINE',
            lastSeen: '2026-12-17T02:00:00Z',
          },
        ],
        page: 1,
        nextPage: 0,
      },
    }),
  });
  for (const width of [1440, 900, 380]) {
    await page.setViewportSize({ width, height: 960 });
    await page.goto(`/home?session=${state.value.id}`);
    await page.getByText('已完成 1 项操作', { exact: true }).click();
    await page.locator('.mainbot-tool-button').click();
    const panel = page.getByRole('region', { name: '工具结果' });
    await expect(panel.getByText('研发设备', { exact: true })).toBeVisible();
    await expect(panel.getByText('在线', { exact: true })).toBeVisible();
    await expect(panel.getByRole('combobox')).toHaveCount(0);
    await expect(panel.getByText('private-device-id')).toHaveCount(0);
    await expect(panel.getByText('nextPage', { exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: '查看', exact: true })).toHaveCount(0);
    await page.screenshot({
      path: `.local/mainbot-inline-result-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
});

/** 精简保留真实日志正文和独立索引状态，不将发布状态互相覆盖。 */
test('工具日志可读且发布与索引状态分开展示', async ({ page }) => {
  const state = await fixture(page, true);
  state.value.actions = [];
  const base = state.value.messages[1]!;
  state.value.messages.push({
    ...base,
    id: 'logs-result',
    role: 'tool',
    kind: 'tool',
    toolName: 'get_execution_logs',
    toolCallId: 'logs',
    content: JSON.stringify({
      data: {
        items: [
          {
            stream: 'stdout',
            data: Buffer.from('正在检查商品目录\n').toString('base64'),
            createdAt: '2026-12-17T02:00:00Z',
          },
        ],
      },
    }),
  });
  await page.goto(`/home?session=${state.value.id}`);
  await page.getByText('已完成 1 项操作', { exact: true }).click();
  await page.locator('.mainbot-tool-button').click();
  const panel = page.getByRole('region', { name: '工具结果' }).last();
  await panel.locator('.ant-collapse-header').first().click();
  await expect(panel.getByText('正在检查商品目录', { exact: true })).toBeVisible();
  state.value.messages.push({
    ...base,
    id: 'publish-result',
    role: 'tool',
    kind: 'tool',
    toolName: 'get_publish_status',
    toolCallId: 'publish',
    content: JSON.stringify({
      data: {
        collection: { name: '商品知识库', state: 'PUBLISHED' },
        index: { state: 'BUILDING', ready: false, processedEntries: 3, totalEntries: 8 },
        items: [],
      },
    }),
  });
  await page.reload();
  await page.getByText('已完成 2 项操作', { exact: true }).click();
  await page.locator('.mainbot-tool-button').last().click();
  await expect(panel.getByText('已发布', { exact: true })).toBeVisible();
  await expect(panel.getByText('索引状态', { exact: true })).toBeVisible();
  await expect(panel.getByText('构建中', { exact: true })).toBeVisible();
});

/** 操作回执按服务端标识归位，勾选只改变新提议，不改变原确认参数。 */
test('多工单汇总、编辑范围和拒绝回执不重复', async ({ page }) => {
  const state = await fixture(page, true);
  const action = state.value.actions[0]!;
  const orders = action.arguments.workorders as Record<string, unknown>[];
  orders.push({ ...orders[0], name: '库存管理' });
  const receipt = {
    ...state.value.messages[1]!,
    role: 'tool' as const,
    kind: 'tool' as const,
    toolName: action.toolName,
    id: 'propose',
    content: JSON.stringify({ actionId: action.id, status: 'PENDING', requiresConfirmation: true }),
  };
  state.value.messages.splice(1, 0, receipt);
  await page.goto('/home?session=' + state.value.id);
  await openWorkorderPlan(page);
  await expect(page.locator('.mainbot-business')).toHaveCount(1);
  await page.screenshot({ path: '.local/mainbot-multi-order.png', animations: 'disabled' });
  await page.getByText('调整方案', { exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '调整工单方案' });
  await expect(dialog.getByLabel('名称', { exact: true }).first()).toHaveValue('商品中心逆向');
  await dialog.getByRole('button', { name: /取\s*消/ }).click();
  await expect(dialog).toHaveCount(0);
  state.value.messages.push({
    ...receipt,
    id: 'reject',
    content: JSON.stringify({ actionId: action.id, status: 'REJECTED' }),
  });
  await page.getByRole('button', { name: /拒\s*绝/ }).click();
  await expect(page.getByText('已拒绝', { exact: true }).first()).toBeVisible();
  await expect(page.locator('.mainbot-tool-button')).toHaveCount(0);
  expect(state.confirms).toBe(0);
});
/** 产物阅读与工单操作隔离，关闭后保留对话上下文。 */
test('仅手动打开知识预览，支持调宽和全屏', async ({ page }) => {
  const state = await fixture(page, true);
  state.value.actions = [];
  state.value.messages.push({
    ...state.value.messages[1]!,
    role: 'tool',
    kind: 'tool',
    id: 'artifact',
    toolName: 'read_artifact',
    content: JSON.stringify({ path: 'order.md', content: '# 订单创建流程' }),
  });
  await page.goto('/home?session=' + state.value.id);
  await page.getByText('已完成 1 项操作', { exact: true }).click();
  await page.locator('.mainbot-tool-button').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('订单创建流程')).toBeVisible();
  const handle = page.getByRole('separator', { name: '调整知识预览宽度' });
  await handle.press('ArrowLeft');
  await expect(handle).toHaveAttribute('aria-valuenow', '800');
  await dialog.getByRole('button', { name: /全\s*屏/ }).click();
  await expect(dialog.getByText('恢复宽度')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('已完成 1 项操作', { exact: true })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});
/** 实时状态必须来自真实任务接口，不能使用提交动作的成功状态替代。 */
test('执行卡片读取当前尝试并合并成功回执', async ({ page }) => {
  const state = await fixture(page, true);
  const task = { id: 'task', attemptId: 'attempt', state: 'QUEUED', name: '商品中心逆向' };
  state.value.actions = [
    {
      ...proposal(),
      toolName: 'start_workorder',
      title: '开始逆向',
      status: 'SUCCEEDED',
      arguments: { workorderId: 'order-1' },
      result: task,
    },
  ];
  state.value.messages.push({
    ...state.value.messages[1]!,
    role: 'tool',
    kind: 'tool',
    id: 'receipt',
    toolName: 'start_workorder',
    content: JSON.stringify(task),
  });
  await page.route('**/api/v1/analyses/task', (route) =>
    route.fulfill({
      json: {
        ...task,
        sourceId: 'repo',
        sourceName: '商品仓库',
        sourceRevision: 0,
        branch: 'main',
        deviceId: 'device',
        deviceName: '研发设备',
        revision: 0,
        attemptNumber: 1,
        state: 'RUNNING',
        commitId: '',
        archiveSha256: '',
        fileCount: 0,
        archiveBytes: 0,
        message: '正在分析仓库',
        createdAt: '2026-12-02T01:00:00Z',
        updatedAt: '2026-12-02T01:01:00Z',
        product: 'retail',
        domain: 'product',
        scope: '商品上架',
        documentsChoice: 'NONE',
        sources: [],
        candidateId: '',
        agentId: 'claude',
      },
    }),
  );
  await page.goto('/home?session=' + state.value.id);
  await openWorkorderPlan(page);
  await expect(page.getByText('正在分析仓库')).toBeVisible();
  await expect(page.locator('.mainbot-tool-button')).toHaveCount(0);
  await expect(page.getByText('提议取消执行')).toHaveCount(0);
  await expect(page.getByText('查看工单')).toHaveAttribute('href', '/workorders?workorder=order-1');
});
/** 工作区只共享筛选范围，浏览工单和清空范围均不得启动设备。 */
test('首页系统选择跨工单刷新保留，清空后恢复全部且不发起对话', async ({ page }) => {
  const state = await fixture(page);
  const scopes: string[] = [];
  await page.route('**/api/v1/workorders?*', (route) => {
    scopes.push(new URL(route.request().url()).searchParams.get('systemId') ?? '');
    return route.fulfill({ json: { items: [], total: 0, page: 1 } });
  });
  await page.goto('/home');
  await page.getByRole('button', { name: /分析系统$/ }).click();
  await expect(page.locator('.mainbot-system-picker')).toContainText('供应链系统');
  await page.getByRole('link', { name: '查看工单' }).click();
  await expect(page.locator('.workspace-scope')).toContainText('供应链系统');
  await page.reload();
  await expect(page.locator('.workspace-scope')).toContainText('供应链系统');
  await expect.poll(() => scopes.at(-1)).toBe('system-1');
  await page.locator('.workspace-scope').click();
  await page.locator('.ant-select-item-option').getByText('全部系统').click();
  await expect.poll(() => scopes.at(-1)).toBe('');
  expect(state.creates + state.sends).toBe(0);
});
test('历史会话删除按钮悬停时保持居中', async ({ page }) => {
  const state = await fixture(page, true);
  state.value.actions = [];
  await page.goto('/home?session=' + state.value.id);
  const button = page.getByRole('button', { name: /删除会话：/ });
  await page.locator('.mainbot-history-link').first().hover();
  const before = await button.boundingBox();
  if (!before) throw new Error('未显示删除按钮');
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  const offsets = await button.evaluate(async (el) => {
    const row = el.closest('.history-row')!.getBoundingClientRect();
    const samples = [];
    for (let i = 0; i < 12; i++) {
      await new Promise(requestAnimationFrame);
      const rect = el.getBoundingClientRect();
      samples.push(Math.abs(rect.y + rect.height / 2 - row.y - row.height / 2));
    }
    return samples;
  });
  expect(Math.max(...offsets)).toBeLessThan(1);
  await page.mouse.move(0, 0);
  expect(await button.boundingBox()).toEqual(before);
});
/** 删除本人会话需二次确认，删除其他会话不能清空未发送消息。 */
for (const current of [true, false])
  test(`删除历史会话与当前输入隔离 ${current}`, async ({ page }) => {
    const state = await fixture(page, true);
    state.value.actions = [];
    let removed = false;
    await page.route('**/api/v1/mainbot/sessions**', (route) => {
      const request = route.request();
      if (request.method() === 'DELETE' && request.url().endsWith('/' + state.value.id)) {
        removed = true;
        return route.fulfill({ status: 204 });
      }
      if (request.url().endsWith('/sessions'))
        return route.fulfill({ json: removed ? [] : [state.value] });
      return route.fallback();
    });
    await page.goto('/home?session=' + state.value.id);
    const input = page.getByRole('textbox', { name: '发送给 Mainbot 的消息' });
    await expect(page.locator('.mainbot-conversation-title')).toHaveText(state.value.title);
    if (!current) {
      await page.getByRole('button', { name: '新建对话', exact: true }).click();
      await expect(page).toHaveURL(/\/home$/);
      await expect(page.locator('.mainbot-history-link[aria-current="page"]')).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: 'Code2Knowledge', exact: true }),
      ).toBeVisible();
      await input.fill('未发送的问题');
    }
    const button = page.getByRole('button', { name: /删除会话：/ });
    if (!current) await expect(input).toHaveValue('未发送的问题');
    await button.click();
    if (!current) await expect(input).toHaveValue('未发送的问题');
    await page
      .getByRole('tooltip')
      .getByRole('button', { name: /取\s*消/ })
      .click();
    expect(removed).toBe(false);
    await button.click();
    await page
      .getByRole('tooltip')
      .getByRole('button', { name: /删\s*除/ })
      .click();
    await expect(page.getByText('暂无会话')).toBeVisible();
    await expect(page).toHaveURL(/\/home$/);
    await expect(input).toHaveValue(current ? '' : '未发送的问题');
    expect(removed).toBe(true);
  });
/** 模型在一句话和加粗标记之间交错发送思考时，正文连续且不会吞掉自然段或跨轮合并。 */
test('思考增量不会切断回答和 Markdown，刷新后仍连续', async ({ page }) => {
  const state = await fixture(page, true);
  state.value.actions = [];
  const [user, answer] = state.value.messages;
  state.value.messages = [
    user!,
    { ...answer!, id: 't1', kind: 'thinking', content: '核对' },
    { ...answer!, content: '我是 Mainbot。\n\n不过按**产' },
    { ...answer!, id: 't2', kind: 'thinking', content: '设定' },
    { ...answer!, id: 'a2', content: '品设定**，我可以直接说明。' },
    { ...user!, id: 'u2', content: '继续' },
    { ...answer!, id: 'a3', content: '下一轮回答' },
  ];
  await page.goto(`/home?session=${state.value.id}`);
  const replies = page.locator('.mainbot-message-assistant .mainbot-markdown');
  await expect(replies).toHaveCount(2);
  await expect(replies.first().locator('p')).toHaveText([
    '我是 Mainbot。',
    '不过按产品设定，我可以直接说明。',
  ]);
  await expect(replies.first().locator('strong')).toHaveText('产品设定');
  await page.getByText('思考过程', { exact: true }).click();
  await expect(page.getByText('核对设定', { exact: true })).toBeVisible();
  await page.reload();
  await expect(replies.first().locator('p').last()).toHaveText('不过按产品设定，我可以直接说明。');
  await page.screenshot({ path: '.local/mainbot-continuous.png' });
});

for (const width of [380, 900, 1440]) {
  test(`附件选择、移除、失败保留、成功恢复与跨会话隔离 ${width}`, async ({ page }) => {
    const state = await fixture(page, true);
    state.value.actions = [];
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/home?session=' + state.value.id);
    const picker = page.getByLabel('选择附件文件');
    await picker.setInputFiles({
      name: '需求.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('仅合成附件正文'),
    });
    await expect(page.getByLabel('待发送附件')).toContainText('需求.md');
    await page.getByRole('button', { name: '移除附件：需求.md' }).click();
    await expect(page.getByLabel('待发送附件')).toHaveCount(0);
    await page.getByRole('textbox', { name: '发送给 Mainbot 的消息' }).evaluate((element) => {
      const data = new DataTransfer();
      data.items.add(new File(['合成粘贴内容'], '粘贴.txt', { type: 'text/plain' }));
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    });
    await expect(page.getByLabel('待发送附件')).toContainText('粘贴.txt');
    await page.getByRole('button', { name: '移除附件：粘贴.txt' }).click();
    const picture = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAGAAAABACAIAAABqVuVZAAAAeklEQVR4nO3QMQ0AIADAMHzhDtHcOODhYEeTCVg65tq6NL4fxAMECBAgQOEAAQIECFA4QIAAAQIUDhAgQIAAhQMECBAgQOEAAQIECFA4QIAAAQIUDhAgQIAAhQMECBAgQOEAAQIECFA4QIAAAQIUDhAgQIAAhQME6K0DFqLKWXP2YuIAAAAASUVORK5CYII=',
      'base64',
    );
    await picker.setInputFiles([
      { name: '界面.png', mimeType: 'image/png', buffer: picture },
      { name: '需求.md', mimeType: 'text/markdown', buffer: Buffer.from('合成要求') },
    ]);
    await expect(page.getByLabel('待发送附件').getByAltText('界面.png')).toBeVisible();
    await page.getByRole('button', { name: '预览图片：界面.png' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    let fail = true;
    await page.route('**/api/v1/mainbot/sessions/*/messages', async (route) => {
      expect(route.request().headers()['content-type']).toContain('multipart/form-data');
      expect(route.request().postDataBuffer()?.toString()).toContain('需求.md');
      if (fail) {
        fail = false;
        return route.fulfill({
          status: 503,
          json: { code: 'UNAVAILABLE', message: '合成上传失败' },
        });
      }
      state.value.messages.push({
        id: 'attachment-message',
        role: 'user',
        kind: 'message',
        content: '请分析附件。',
        createdAt: '2026-12-21T00:00:00Z',
        state: 'done',
        toolName: '',
        toolCallId: '',
        attachments: [
          { id: 'attached-picture', name: '界面.png', mimeType: 'image/png', size: picture.length },
          { id: 'attached-text', name: '需求.md', mimeType: 'text/plain', size: 12 },
        ],
      });
      return route.fulfill({ json: state.value });
    });
    await page.route('**/attachments/attached-picture', (route) =>
      route.fulfill({ contentType: 'image/png', body: picture }),
    );
    await page.getByRole('button', { name: '发送消息', exact: true }).click();
    await expect(page.getByText('合成上传失败')).toBeVisible();
    await expect(page.getByLabel('待发送附件')).toContainText('需求.md');
    await page.getByRole('button', { name: '发送消息', exact: true }).click();
    await expect(page.getByLabel('待发送附件')).toHaveCount(0);
    await expect(page.getByRole('link', { name: '下载附件：需求.md' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('link', { name: '下载附件：需求.md' })).toBeVisible();
    await picker.setInputFiles({
      name: '未发送.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('unsent'),
    });
    await page.evaluate(() => {
      history.pushState({}, '', '/home?session=22222222-2222-4222-8222-222222222222');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expect(page.getByLabel('待发送附件')).toHaveCount(0);
    await page.goto('/home?session=' + state.value.id);
    await expect(page.getByRole('link', { name: '下载附件：需求.md' })).toBeVisible();
    await page
      .getByLabel('选择附件文件')
      .setInputFiles({ name: '截图.png', mimeType: 'image/png', buffer: picture });
    await expect(page.getByLabel('待发送附件')).toBeVisible();
    await page.screenshot({ path: `.local/mainbot-attachments-${width}.png`, fullPage: true });
    await page.getByRole('button', { name: '切换深色' }).click();
    await page.screenshot({ path: `.local/mainbot-attachments-dark-${width}.png`, fullPage: true });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
  });
}

for (const width of [380, 900, 1440]) {
  test(`工单汇总抽屉批量启动与部分失败 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    const state = await fixture(page, true);
    const action = proposal();
    action.status = 'SUCCEEDED';
    action.result = { items: [{ id: 'order-1' }, { id: 'order-2' }] };
    state.value.actions = [action];
    const started: string[] = [];
    await page.route('**/api/v1/workorders/**', async (route) => {
      const id = new URL(route.request().url()).pathname.split('/')[4]!;
      if (route.request().method() === 'POST') {
        started.push(id);
        if (id === 'order-1')
          return route.fulfill({
            json: {
              id: 'task-1',
              sourceId: 'source-1',
              sourceName: '仓库',
              sourceRevision: 0,
              branch: 'main',
              deviceId: 'device-1',
              deviceName: '研发设备',
              name: '商品建档逆向',
              revision: 0,
              attemptNumber: 1,
              attemptId: 'attempt-1',
              state: 'QUEUED',
              commitId: '',
              archiveSha256: '',
              fileCount: 0,
              archiveBytes: 0,
              message: '等待设备执行',
              createdAt: '2026-12-17T02:00:00Z',
              updatedAt: '2026-12-17T02:00:00Z',
              product: 'retail',
              domain: 'product',
              scope: '检查商品业务流程',
              documentsChoice: 'NONE',
              sources: [],
              candidateId: '',
              agentId: 'codex',
            },
          });
        return route.fulfill({
          status: 409,
          json: { code: 'REVISION_CONFLICT', message: '配置已更新，请刷新后重试' },
        });
      }
      return route.fulfill({
        json: {
          id,
          revision: 0,
          definition: {
            name: id === 'order-1' ? '商品建档逆向' : '商品价格逆向',
            scope: '检查商品业务流程',
            product: 'retail',
            domain: 'product',
            sources: [],
            documentsChoice: 'NONE',
            deviceId: 'device-1',
            agentId: 'codex',
            requestId: null,
          },
          currentTaskId: id === 'order-1' && started.includes(id) ? 'task-1' : '',
          executionIds: [],
          state: id === 'order-1' && started.includes(id) ? 'QUEUED' : 'DRAFT',
          publicationState: 'NONE',
          createdAt: '2026-12-17T02:00:00Z',
          updatedAt: '2026-12-17T02:00:00Z',
        },
      });
    });
    await page.goto(`/home?session=${state.value.id}`);
    const summary = page.locator('.mainbot-workorders-summary');
    await expect(summary).toHaveCount(1);
    await expect(page.getByRole('region', { name: '操作卡片', exact: true })).toHaveCount(0);
    await summary.click();
    const drawer = page.locator('.mainbot-workorders-drawer');
    await expect(drawer.getByText('商品建档逆向', { exact: true })).toBeVisible();
    await drawer.getByRole('checkbox', { name: 'Select all' }).check();
    await drawer.getByRole('button', { name: '批量开始逆向' }).click();
    expect(started).toEqual([]);
    const confirmation = page.getByRole('dialog', { name: '开始逆向', exact: true });
    await expect(confirmation.getByText('检查商品业务流程').first()).toBeVisible();
    await confirmation.getByRole('button', { name: '开始逆向', exact: true }).click();
    await expect(drawer.getByText('配置已更新，请刷新后重试')).toHaveCount(1);
    expect(started).toEqual(['order-1', 'order-2']);
    await expect(
      drawer
        .getByRole('row')
        .filter({ hasText: '商品建档逆向' })
        .getByRole('button', { name: '开始逆向', exact: true }),
    ).toBeDisabled();
    await drawer.getByRole('button', { name: '刷新', exact: true }).click();
    await expect(drawer.getByText('配置已更新，请刷新后重试')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await expect(drawer.locator('.ant-spin-spinning')).toHaveCount(0);
    await expect(drawer.getByText('已选 0 项', { exact: true })).toBeVisible();
    await page.screenshot({
      path: `.local/mainbot-workorders-drawer-${width}.png`,
      fullPage: true,
    });
    await drawer.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(summary).toBeFocused();
    if (width === 900) {
      await page.getByRole('button', { name: '切换深色' }).click();
      await summary.click();
      await expect(drawer.locator('.ant-spin-spinning')).toHaveCount(0);
      await page.screenshot({
        path: '.local/mainbot-workorders-drawer-dark-900.png',
        fullPage: true,
        animations: 'disabled',
      });
    }
  });
}

test('多份待创建工单只显示一个汇总入口，草稿逐行展示', async ({ page }) => {
  const state = await fixture(page, true);
  const action = proposal();
  action.arguments.workorders = Array.from({ length: 16 }, (_, i) => ({
    name: `业务域工单${i + 1}`,
    scope: '检查业务域边界',
  }));
  state.value.actions = [action];
  await page.goto(`/home?session=${state.value.id}`);
  await expect(page.locator('.mainbot-workorders-summary')).toContainText('16 项');
  await page.locator('.mainbot-workorders-summary').click();
  const drawer = page.locator('.mainbot-workorders-drawer');
  await expect(drawer.getByRole('row')).toHaveCount(11);
  await expect(drawer.getByText('业务域工单1', { exact: true })).toBeVisible();
  await expect(drawer.getByRole('button', { name: '批量开始逆向' })).toBeDisabled();
});

/** 已保存草稿的读取权限不会隐式授予启动权限。 */
test('工单抽屉无启动权限时不可选择或批量派发', async ({ page }) => {
  const state = await fixture(page, true);
  state.canStart = false;
  const action = proposal();
  action.status = 'SUCCEEDED';
  action.result = { items: [{ id: 'order-1' }] };
  state.value.actions = [action];
  await page.goto(`/home?session=${state.value.id}`);
  await page.locator('.mainbot-workorders-summary').click();
  const drawer = page.locator('.mainbot-workorders-drawer');
  await expect(drawer.getByText('商品中心逆向', { exact: true })).toBeVisible();
  await expect(drawer.getByRole('button', { name: '开始逆向', exact: true })).toBeDisabled();
  await expect(drawer.getByRole('button', { name: '批量开始逆向', exact: true })).toBeDisabled();
  await expect(drawer.getByRole('checkbox').last()).toBeDisabled();
  expect(state.confirms).toBe(0);
});

/** 工具插入不能把自然语言切成孤立字句，失败和确认仍可见；截图使用合成 API 场景。 */
for (const width of [1440, 900, 380]) {
  test(`轮次阅读聚合与执行动态 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 960 });
    const state = await fixture(page, true);
    const base = state.value.messages[1]!;
    const action = state.value.actions[0]!;
    action.status = 'SUCCEEDED';
    action.result = { items: Array.from({ length: 12 }, (_, i) => ({ id: `order-${i + 1}` })) };
    state.value.messages[0]!.content = '检查这些工单，准备开始逆向。';
    state.value.messages = [
      state.value.messages[0]!,
      { ...base, id: 'thinking', kind: 'thinking', content: '核对工单当前版本' },
      { ...base, content: '先' },
    ];
    for (let i = 0; i < 12; i++) {
      state.value.messages.push({
        ...base,
        id: `tool-${i}`,
        role: 'tool',
        kind: 'tool',
        toolName: 'get_workorder',
        toolCallId: `call-${i}`,
        content: JSON.stringify({ data: { name: `业务域工单${i + 1}`, state: 'DRAFT' } }),
      });
      if (i === 0)
        state.value.messages.push({
          ...base,
          id: 'middle',
          content: '读取这 12 个工单的当前版本，再提议启动。\n\n12 个工单现',
        });
      if (i === 6)
        state.value.messages.push({ ...base, id: 'end', content: '在均为草稿，可以开始逆向。' });
    }
    await page.goto(`/home?session=${state.value.id}`);
    const answer = page.locator('.mainbot-message-assistant .mainbot-markdown');
    await expect(answer).toHaveCount(1);
    await expect(answer).toHaveText(
      '先读取这 12 个工单的当前版本，再提议启动。 12 个工单现在均为草稿，可以开始逆向。',
    );
    await expect(page.getByText('已完成 12 项操作', { exact: true })).toBeVisible();
    const activity = page.locator('.mainbot-activity');
    await expect(
      page.locator('.mainbot-message-assistant').getByText('思考过程', { exact: true }),
    ).toBeVisible();
    await expect(page.locator('.mainbot-message-assistant .mainbot-activity')).toHaveCount(1);
    expect(
      await page
        .locator('.mainbot-message-user .mainbot-message-avatar')
        .evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe(
      await page.locator('.mainbot-page').evaluate((el) => {
        const marker = document.createElement('span');
        marker.style.color = 'var(--accent)';
        el.append(marker);
        const color = getComputedStyle(marker).color;
        marker.remove();
        return color;
      }),
    );
    expect((await activity.boundingBox())!.y).toBeLessThan((await answer.boundingBox())!.y);
    expect(
      Math.abs((await activity.boundingBox())!.x - (await answer.boundingBox())!.x),
    ).toBeLessThan(2);
    await expect(page.locator('.mainbot-tool-button:visible')).toHaveCount(0);
    await expect(page.locator('.mainbot-workorders-summary')).toHaveCount(1);
    await page.screenshot({
      path: `.local/mainbot-reading-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('button', { name: /已完成 12 项操作/ }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.mainbot-tool-button:visible')).toHaveCount(12);
    if (width === 1440)
      await page.screenshot({
        path: '.local/mainbot-reading-expanded.png',
        fullPage: true,
        animations: 'disabled',
      });
    await page.getByText('已完成 12 项操作', { exact: true }).click();
    state.value.messages.push({
      ...base,
      id: 'failed',
      role: 'tool',
      kind: 'tool',
      toolName: 'inspect_repository',
      state: 'error',
      toolCallId: 'failed-call',
      content: '',
    });
    await page.reload();
    await expect(answer).toHaveCount(1);
    await expect(page.locator('.mainbot-tool-button').filter({ hasText: '失败' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    if (width === 900) {
      await page.getByRole('button', { name: '切换深色' }).click();
      await page.screenshot({
        path: '.local/mainbot-reading-dark.png',
        fullPage: true,
        animations: 'disabled',
      });
    }
  });
}

/** 未识别消息与确认单是硬边界，不能被阅读聚合吞掉或跨越拼接。 */
test('阅读聚合保留未知消息和人工确认边界', async ({ page }) => {
  const state = await fixture(page, true);
  const base = state.value.messages[1]!;
  state.value.messages.push(
    { ...base, id: 'legacy', role: 'tool', kind: 'message', content: '历史设备提示' },
    { ...base, id: 'after-legacy', content: '等待确认后再创建。' },
    {
      ...base,
      id: 'confirmation',
      role: 'tool',
      kind: 'tool',
      toolName: 'create_workorders',
      toolCallId: 'confirmation',
      content: JSON.stringify({ actionId: 'action-1', status: 'PENDING' }),
    },
    { ...base, id: 'after-confirmation', kind: 'error', content: '连接中断，请重试。' },
  );
  await page.goto(`/home?session=${state.value.id}`);
  await expect(page.getByText('历史设备提示', { exact: true })).toBeVisible();
  await expect(page.getByText('等待确认后再创建。', { exact: true })).toBeVisible();
  await expect(page.getByText('连接中断，请重试。', { exact: true })).toBeVisible();
  await expect(page.locator('.mainbot-workorders-summary')).toHaveCount(1);
  expect(state.confirms).toBe(0);
});
