/** Agent阅读投影的隔离浏览器验收；协议为合成样本，不冒充真实模型执行或业务授权验收。 */
import { expect, test, type Page } from '@playwright/test';
import type { ExecutionLogItem } from '../../apps/web/src/execution-log-reader';
import type { ApiFailure } from '../../apps/web/src/api';

/** 单条测试输出；字节由测试编码，不包含本机任务或凭证。 */
interface Sample {
  /** 合成输出通道。 */
  stream: 'stdout' | 'stderr' | 'runtime';
  /** 原始文本或协议对象；对象按NDJSON编码。 */
  value: string | object;
}

/** @param page 当前独立测试页面 @returns 加载Vite预编译环境；不依赖登录或运行中的业务任务 */
async function environment(page: Page): Promise<void> {
  await page.route('**/actuator/health', (route) => route.fulfill({ json: { status: 'UP' } }));
  await page.goto('/diagnostics');
}

/** @param page 已加载同源Vite环境的页面 @param samples 合成有序输出 @param split 是否按单字节切分 @returns 终态阅读投影，不打印原始内容 */
async function project(page: Page, samples: Sample[], split = false) {
  return page.evaluate(
    async ({ samples, split }) => {
      const modulePath = '/src/execution-log-reader.ts';
      const { ExecutionLogReader } = await import(modulePath);
      const reader = new ExecutionLogReader();
      for (const sample of samples) {
        const bytes = new TextEncoder().encode(
          typeof sample.value === 'string' ? sample.value : `${JSON.stringify(sample.value)}\n`,
        );
        if (split) for (const byte of bytes) reader.push(sample.stream, new Uint8Array([byte]));
        else reader.push(sample.stream, bytes);
      }
      reader.finish();
      return reader.snapshot() as ExecutionLogItem[];
    },
    { samples, split },
  );
}

/** @param page 已加载同源环境的页面 @param running 是否模拟执行中 @returns 挂载实际日志组件，不替换生产路由或会话权限 */
async function mount(page: Page, running = false): Promise<void> {
  await page.evaluate(async (running) => {
    const path = '/src/features/workorders/ExecutionOutput.tsx';
    const source = await (await fetch(path)).text();
    const reactPath = source.match(/"([^"]*\/react\.js\?[^"]*)"/)?.[1];
    if (!reactPath) throw new Error('Vite React入口不可用');
    const React = (await import(reactPath)).default;
    const domPath = `/node_modules/.vite/deps/react-dom_client.js${new URL(reactPath, location.origin).search}`;
    const ReactDOM = (await import(domPath)).default;
    const Output = (await import(path)).default;
    const themePath = '/src/app/AppearanceProvider.tsx';
    const AppearanceProvider = (await import(themePath)).default;
    const existing = document.getElementById('root');
    if (existing) existing.hidden = true;
    const root = document.createElement('div');
    root.style.cssText = 'padding:16px; min-width:0';
    document.body.append(root);
    ReactDOM.createRoot(root).render(
      React.createElement(
        AppearanceProvider,
        null,
        React.createElement(Output, {
          taskId: 'log-test',
          attemptId: 'attempt',
          running,
          agent: 'claude',
        }),
      ),
    );
  }, running);
}

/** @returns Claude工具调用、思考与结果的合成协议，验证快照替换和工具ID回填 */
function claudeSamples(): Sample[] {
  return [
    { stream: 'runtime', value: '\r\n[运行时 2026-11-27T02:03:04.567Z] 正在准备原料\r\n' },
    {
      stream: 'stdout',
      value: { type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: '' },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: '先核对入口和授权边界。' },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 1,
          delta: { type: 'text_delta', text: '正在检查来源。' },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          index: 2,
          content_block: { type: 'tool_use', id: 'tool-1', name: 'Bash', input: {} },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 2,
          delta: { type: 'input_json_delta', partial_json: '{"command":"rg ' },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 2,
          delta: { type: 'input_json_delta', partial_json: '退款 src"}' },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'assistant',
        message: {
          id: 'm1',
          content: [
            { type: 'thinking', thinking: '先核对入口和授权边界。' },
            { type: 'text', text: '正在检查来源。' },
            { type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'rg 退款 src' } },
          ],
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tool-1',
              content: '命中入口\n权限检查\n业务方法\n事务边界\n状态更新\n测试断言',
              is_error: false,
            },
          ],
        },
      },
    },
    { stream: 'stdout', value: { type: 'result', subtype: 'success', result: '正在检查来源。' } },
  ];
}

test('Claude增量按UTF8字节切分仍可合并，最终快照不重复，工具结果回填原调用', async ({ page }) => {
  await environment(page);
  const items = await project(page, claudeSamples(), true);
  expect(items.filter((item) => item.kind === 'message')).toHaveLength(1);
  expect(items.find((item) => item.kind === 'message')?.body).toBe('正在检查来源。');
  expect(items.filter((item) => item.kind === 'thinking')).toHaveLength(1);
  expect(items.find((item) => item.kind === 'tool')).toMatchObject({
    title: 'Bash',
    input: 'rg 退款 src',
    state: 'done',
    body: expect.stringContaining('测试断言'),
  });
  expect(items[0]?.title).toBe('[2026-11-27 10:03:04 +08:00] [运行时] 正在准备原料');
});

test('Codex和OpenCode合并更新，错误和未知事件保留，stderr不被误当工具失败', async ({ page }) => {
  await environment(page);
  const items = await project(
    page,
    [
      {
        stream: 'stdout',
        value: {
          type: 'item.started',
          item: { id: 'i1', type: 'command_execution', command: 'ls src' },
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'item.completed',
          item: {
            id: 'i1',
            type: 'command_execution',
            command: 'ls src',
            aggregated_output: '权限不足',
            exit_code: 1,
          },
        },
      },
      { stream: 'stdout', value: { type: 'text', part: { id: 'p1', text: '检查' } } },
      { stream: 'stdout', value: { type: 'text', part: { id: 'p1', text: '检查完成' } } },
      { stream: 'stderr', value: '\u001b[33m兼容性提示\u001b[0m\n' },
      { stream: 'stdout', value: { type: 'future_protocol', payload: '<script>不执行</script>' } },
      { stream: 'stdout', value: { type: 'turn.failed', error: { message: '服务拒绝' } } },
      { stream: 'stdout', value: '{"未完成":"中文' },
    ],
    true,
  );
  expect(items.filter((item) => item.kind === 'tool')).toHaveLength(1);
  expect(items.find((item) => item.kind === 'tool')).toMatchObject({
    input: 'ls src',
    body: '权限不足',
    state: 'error',
  });
  expect(items.filter((item) => item.kind === 'message').map((item) => item.body)).toEqual([
    '检查完成',
  ]);
  expect(items.find((item) => item.title === '标准错误输出')).toMatchObject({
    body: '兼容性提示',
    state: 'none',
  });
  expect(items.find((item) => item.title === '其他事件')?.body).toContain(
    '<script>不执行</script>',
  );
  expect(items.find((item) => item.kind === 'error')?.body).toBe('服务拒绝');
  expect(items.at(-1)?.body).toContain('未完成');
});

test('统一日志默认折叠思考与长结果，支持键盘展开及窄屏；失权清空正文', async ({ page }) => {
  await environment(page);
  let denied = false;
  let rows = claudeSamples().map((sample, index) => ({
    id: String(index + 1),
    attemptId: 'attempt',
    sequence: index + 1,
    stream: sample.stream,
    data: Buffer.from(
      typeof sample.value === 'string' ? sample.value : `${JSON.stringify(sample.value)}\n`,
    ).toString('base64'),
    createdAt: '2026-11-27T02:03:04Z',
  }));
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) =>
    denied
      ? route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '无权读取' } })
      : route.fulfill({ json: rows }),
  );
  await mount(page, true);
  const log = page.getByRole('region', { name: '执行日志', exact: true });
  await expect(log).toHaveAttribute('data-output-bytes', /^[1-9]\d*$/);
  const readable = log.getByLabel('可读执行日志');
  await expect(readable).toBeVisible();
  await expect(readable.getByText('先核对入口和授权边界。', { exact: true })).toHaveCount(0);
  await expect(readable.getByText('stream_event')).toHaveCount(0);
  await expect(readable.getByText('还有 3 行', { exact: false })).toHaveCount(0);
  const thought = readable.getByRole('button', { name: /思考/ });
  await thought.focus();
  await page.keyboard.press('Enter');
  await expect(readable.getByText('先核对入口和授权边界。', { exact: true })).toBeVisible();
  await readable.getByRole('button', { name: /Bash/ }).click();
  await expect(readable.getByText('命中入口', { exact: false })).toContainText('测试断言');
  await expect(log.getByText('原始日志', { exact: true })).toHaveCount(0);
  await expect(log.getByText('阅读视图', { exact: true })).toHaveCount(0);
  rows = [];
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: width === 380 ? 620 : 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: `test-results/execution-readable-${width}.png` });
  }
  denied = true;
  await expect(log.getByRole('alert')).toContainText('无权读取');
  await expect(readable).toBeHidden();
  await expect(readable).toHaveCount(0);
  await expect(log.locator('.xterm')).toHaveCount(0);
});

test('最大200片日志仍可读取，超过2MiB拒绝，权限错误不被吞掉', async ({ page }) => {
  await environment(page);
  let mode = 'page';
  const rows = Array.from({ length: 200 }, (_, i) => ({
    id: String(i + 1),
    attemptId: 'attempt',
    sequence: i + 1,
    stream: 'stdout',
    data: Buffer.alloc(4096, 97).toString('base64'),
    createdAt: '2026-11-27T00:00:00Z',
  }));
  await page.route('**/api/v1/analyses/budget-test/events?after=*', (route) =>
    mode === 'page'
      ? route.fulfill({ json: rows })
      : mode === 'large'
        ? route.fulfill({ body: ' '.repeat(2097153), contentType: 'application/json' })
        : route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '无权读取' } }),
  );
  /** @returns 日志接口结果或受控状态，不输出正文 */
  async function invoke() {
    return page.evaluate(async () => {
      const path = '/src/api.ts';
      const { executionEvents } = await import(path);
      try {
        return { count: (await executionEvents('budget-test')).length as number };
      } catch (error) {
        return { rejected: true, status: (error as ApiFailure).status };
      }
    });
  }
  expect((await invoke()).count).toBe(200);
  mode = 'large';
  expect((await invoke()).rejected).toBe(true);
  mode = 'denied';
  expect((await invoke()).status).toBe(403);
});

test('Claude逐块单元素快照不会覆盖前一段正文，后到工具结果关联唯一调用', async ({ page }) => {
  await environment(page);
  const items = await project(page, [
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: { type: 'message_start', message: { id: 'single-blocks' } },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: '保留这段正文' },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'assistant',
        message: { id: 'single-blocks', content: [{ type: 'text', text: '保留这段正文' }] },
      },
    },
    {
      stream: 'stdout',
      value: { type: 'stream_event', event: { type: 'content_block_stop', index: 0 } },
    },
    {
      stream: 'stdout',
      value: {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'tool_use', id: 'tool-single', name: 'Read', input: {} },
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'assistant',
        message: {
          id: 'single-blocks',
          content: [
            {
              type: 'tool_use',
              id: 'tool-single',
              name: 'Read',
              input: { file_path: 'src/order.ts' },
            },
          ],
        },
      },
    },
    {
      stream: 'stdout',
      value: { type: 'stream_event', event: { type: 'content_block_stop', index: 1 } },
    },
    {
      stream: 'stdout',
      value: {
        type: 'user',
        message: {
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tool-single',
              is_error: true,
              content: '读取被拒绝',
            },
          ],
        },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'item.completed',
        item: { id: 'notice', type: 'error', message: '模型元数据提示' },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'item.completed',
        item: { id: 'change', type: 'file_change', changes: [{ path: 'a.ts', kind: 'add' }] },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'item.completed',
        item: { id: 'search', type: 'web_search', query: '授权规则' },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'item.completed',
        item: { id: 'todo', type: 'todo_list', items: [{ text: '核对入口', completed: true }] },
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'item.completed',
        item: { id: 'future', type: 'future_item', useful: '未知内容也保留' },
      },
    },
  ]);
  expect(items.filter((item) => item.kind === 'message').map((item) => item.body)).toEqual([
    '保留这段正文',
  ]);
  expect(items.filter((item) => item.title === 'Read')).toEqual([
    expect.objectContaining({ body: '读取被拒绝', state: 'error', input: 'src/order.ts' }),
  ]);
  expect(items.find((item) => item.kind === 'error')?.body).toBe('模型元数据提示');
  expect(items.find((item) => item.title === '文件变更')?.body).toContain('a.ts');
  expect(items.find((item) => item.title === '网页检索')?.input).toBe('授权规则');
  expect(items.find((item) => item.title === '任务清单')?.body).toContain('核对入口');
  expect(items.at(-1)?.body).toContain('未知内容也保留');
});

test('终态日志持续复核权限，空轮询不打断历史阅读，重新聚焦立即失权清空', async ({ page }) => {
  await environment(page);
  let requests = 0;
  let denied = false;
  const rows = Array.from({ length: 65 }, (_, i) => ({
    id: String(i + 1),
    attemptId: 'attempt',
    sequence: i + 1,
    stream: 'runtime',
    data: Buffer.from(`[运行时 2026-11-27T02:03:04.000Z] 第${i}次设备操作\r\n`).toString('base64'),
    createdAt: '2026-11-27T02:03:04Z',
  }));
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) => {
    requests++;
    return denied
      ? route.fulfill({ status: 403, json: { code: 'FORBIDDEN', message: '终态权限已撤销' } })
      : route.fulfill({
          json: new URL(route.request().url()).searchParams.get('after') === '0' ? rows : [],
        });
  });
  await mount(page, false);
  const log = page.getByRole('region', { name: '执行日志', exact: true });
  await expect(log).toHaveAttribute('data-output-bytes', /^[1-9]\d*$/);
  const readable = log.getByLabel('可读执行日志');
  await readable.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect.poll(() => requests, { timeout: 6000 }).toBeGreaterThan(1);
  expect(await readable.evaluate((el) => el.scrollTop)).toBe(0);
  denied = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(log.getByRole('alert')).toContainText('终态权限已撤销');
  await expect(readable).toBeHidden();
  await expect(log.locator('.xterm')).toHaveCount(0);
});

test('长历史按视口虚拟挂载并可搜索翻阅，工具失败有读屏状态', async ({ page }) => {
  await environment(page);
  const rows = Array.from({ length: 450 }, (_, i) => ({
    id: String(i + 1),
    attemptId: 'attempt',
    sequence: i + 1,
    stream: 'stdout',
    data: Buffer.from(
      `${JSON.stringify({ type: 'item.completed', item: { id: String(i), type: 'command_execution', command: `查看来源 ${i}`, aggregated_output: '', exit_code: i === 449 ? 1 : 0 } })}\n`,
    ).toString('base64'),
    createdAt: '2026-11-27T02:03:04Z',
  }));
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    return route.fulfill({ json: rows.slice(after, after + 200) });
  });
  await mount(page);
  const readable = page.getByLabel('可读执行日志');
  await expect(readable.getByRole('button', { name: /失败.*查看来源 449/ })).toBeVisible();
  await readable.getByRole('button', { name: /执行命令 449 次/ }).click();
  await expect(readable.getByText('查看来源 0', { exact: true })).toBeVisible();
  expect(await readable.locator('.execution-log-item').count()).toBeLessThan(100);
  const search = page.getByRole('searchbox');
  await search.fill('查看来源 448');
  await expect(readable.locator('mark.selected')).toHaveText('查看来源 448');
  await page.getByRole('button', { name: '回到最新' }).click();
  await expect(readable.getByRole('button', { name: /失败.*查看来源 449/ })).toBeVisible();
});

/** 验证异常缺少块起始事件时仍按明确协议恢复，状态及结构化产物不泄漏JSON预览。 */
test('缺失起始块的流式增量可恢复，模型请求与产物参数可读', async ({ page }) => {
  await environment(page);
  const values = await project(
    page,
    [
      { stream: 'stdout', value: { type: 'system', subtype: 'status', status: 'requesting' } },
      {
        stream: 'stdout',
        value: {
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'text_delta', text: '恢复正文' },
          },
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'stream_event',
          event: {
            type: 'content_block_start',
            index: 1,
            content_block: {
              type: 'tool_use',
              id: 'artifact',
              name: 'StructuredOutput',
              input: {},
            },
          },
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            index: 1,
            delta: { type: 'input_json_delta', partial_json: '{"files":[{"path":"notes.md"}]}' },
          },
        },
      },
    ],
    true,
  );
  expect(values.some((item) => item.title === '正在请求模型')).toBe(true);
  expect(values.filter((item) => item.kind === 'message').map((item) => item.body)).toEqual([
    '恢复正文',
  ]);
  const artifact = values.find((item) => item.title === '生成产物');
  expect(artifact?.input).toBe('正在生成产物');
  expect(artifact?.body).toContain('notes.md');
  expect(values.some((item) => item.title === '其他事件' || item.title === 'Agent 输出')).toBe(
    false,
  );
});

/** 验证工具起始事件丢失后的快照归并与失败结果不会冒充成功回答。 */
test('工具增量恢复后快照及结果只更新一个调用，错误结果不生成成功回答', async ({ page }) => {
  await environment(page);
  const values = await project(
    page,
    [
      {
        stream: 'stdout',
        value: {
          type: 'stream_event',
          event: { type: 'message_start', message: { id: 'restore' } },
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'stream_event',
          event: {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'input_json_delta', partial_json: '{"files":[{"path":"one.md"}]}' },
          },
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'assistant',
          message: {
            id: 'restore',
            content: [
              {
                type: 'tool_use',
                id: 'restored-tool',
                name: 'StructuredOutput',
                input: { files: [{ path: 'one.md' }] },
              },
            ],
          },
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'user',
          message: {
            content: [{ type: 'tool_result', tool_use_id: 'restored-tool', content: '回填结果' }],
          },
        },
      },
      { stream: 'stdout', value: { type: 'result', is_error: true, result: '合成模型连接失败' } },
    ],
    true,
  );
  expect(values.filter((item) => item.kind === 'tool')).toHaveLength(1);
  expect(values.find((item) => item.kind === 'tool')).toMatchObject({
    title: '生成产物',
    state: 'done',
    body: '回填结果',
  });
  expect(values.some((item) => item.kind === 'message')).toBe(false);
  expect(values.find((item) => item.kind === 'error')?.body).toBe('合成模型连接失败');
});

test('ACP统一会话事件：跨字节合并思考和状态，批次互不覆盖', async ({ page }) => {
  await environment(page);
  const values = await project(
    page,
    [
      {
        stream: 'stdout',
        value: {
          type: 'c2k.agent',
          id: 'one:session',
          kind: 'notice',
          text: 'ACP 会话已建立',
          state: 'running',
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'c2k.agent',
          id: 'one:thought',
          kind: 'thinking',
          text: '核对',
          state: 'running',
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'c2k.agent',
          id: 'one:thought',
          kind: 'thinking',
          text: '仓库与资料',
          state: 'done',
        },
      },
      {
        stream: 'stdout',
        value: { type: 'c2k.agent', id: 'one:session', kind: 'notice', text: '', state: 'done' },
      },
      {
        stream: 'stdout',
        value: {
          type: 'c2k.agent',
          id: 'two:thought',
          kind: 'thinking',
          text: '第二批',
          state: 'done',
        },
      },
    ],
    true,
  );
  expect(values).toHaveLength(3);
  expect(values[0]).toMatchObject({ title: 'ACP 会话已建立', body: '', state: 'done' });
  expect(values[1]).toMatchObject({ title: '思考', body: '核对仓库与资料', state: 'done' });
  expect(values[2]?.body).toBe('第二批');
});

/** 验证迟到参数、分页位置和工具终态合并为唯一日志项，不将写入正文暴露到视图。 */
test('任务工具参数更新保留摘要、完成状态且不重复正文', async ({ page }) => {
  await environment(page);
  const values = await project(
    page,
    [
      {
        stream: 'stdout',
        value: {
          type: 'c2k.agent',
          id: 'tool-1',
          kind: 'tool',
          title: '列出文件',
          text: '',
          state: 'running',
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'c2k.agent',
          id: 'tool-1',
          kind: 'tool',
          title: '列出文件',
          input: 'code/ · 偏移 200',
          text: '',
          state: 'running',
        },
      },
      {
        stream: 'stdout',
        value: {
          type: 'c2k.agent',
          id: 'tool-1',
          kind: 'tool',
          title: '列出文件',
          text: '',
          state: 'done',
        },
      },
    ],
    true,
  );
  expect(values).toHaveLength(1);
  expect(values[0]).toMatchObject({
    title: '列出文件',
    input: 'code/ · 偏移 200',
    state: 'done',
    body: '',
  });
  const cleared = await project(page, [
    {
      stream: 'stdout',
      value: {
        type: 'c2k.agent',
        id: 'clear',
        kind: 'tool',
        title: '读取文件',
        input: 'code/old.ts',
        text: '',
        state: 'running',
      },
    },
    {
      stream: 'stdout',
      value: {
        type: 'c2k.agent',
        id: 'clear',
        kind: 'tool',
        title: '读取文件',
        input: '',
        text: '',
        state: 'done',
      },
    },
  ]);
  expect(cleared[0]).toMatchObject({ input: '', state: 'done' });
});

/** 验证连续完成工具默认合并，失败及运行中独立可见；展开、键盘和窄屏不丢内容。 */
test('完成工具组可展开且运行项实时可见，窗口与主题适配', async ({ page }) => {
  await environment(page);
  const events = [
    { id: 'one', title: '列出文件', input: 'code/ · 偏移 0', state: 'done' },
    { id: 'two', title: '列出文件', input: 'code/ · 偏移 200', state: 'done' },
    {
      id: 'three',
      title: '读取文件',
      input: 'code/very-long-directory/'.repeat(8) + 'main.ts · 起始行 1',
      state: 'running',
    },
    { id: 'four', title: '搜索内容', input: '权限检查', state: 'error' },
  ];
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) =>
    route.fulfill({
      json:
        new URL(route.request().url()).searchParams.get('after') === '0'
          ? events.map((event, index) => ({
              id: String(index + 1),
              attemptId: 'attempt',
              sequence: index + 1,
              stream: 'stdout',
              data: Buffer.from(
                JSON.stringify({ type: 'c2k.agent', kind: 'tool', text: '', ...event }) + '\n',
              ).toString('base64'),
              createdAt: '2026-11-30T08:00:00Z',
            }))
          : [],
    }),
  );
  await mount(page, true);
  const readable = page.getByLabel('可读执行日志');
  const group = readable.getByRole('button', { name: /列出文件 2 次/ });
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await expect(readable.getByRole('button', { name: /读取文件.*进行中/ })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(readable.getByRole('button', { name: /搜索内容.*失败/ })).toBeVisible();
  await group.focus();
  await page.keyboard.press('Enter');
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(readable.getByText('code/ · 偏移 200', { exact: true })).toBeVisible();
  for (const width of [380, 900, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1100, height: 850 });
  await page.screenshot({ path: '.local/execution-tools-light.png', fullPage: true });
  await page.evaluate(() =>
    window.dispatchEvent(new StorageEvent('storage', { key: 'c2k-appearance', newValue: 'dark' })),
  );
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: '.local/execution-tools-dark.png', fullPage: true });
});

/** 验证流式数据超过200条挂载窗口时，同一连续工具组保持展开和键盘焦点。 */
test('连续工具组跨日志窗口保持展开和焦点', async ({ page }) => {
  await environment(page);
  let released = false;
  const rows = Array.from({ length: 201 }, (_, index) => ({
    id: String(index + 1),
    attemptId: 'attempt',
    sequence: index + 1,
    stream: 'stdout',
    data: Buffer.from(
      JSON.stringify({
        type: 'c2k.agent',
        id: `tool-${index}`,
        kind: 'tool',
        title: '读取文件',
        input: `code/file-${index}.ts`,
        text: '',
        state: 'done',
      }) + '\n',
    ).toString('base64'),
    createdAt: '2026-11-30T08:00:00Z',
  }));
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    return route.fulfill({ json: rows.slice(after, released ? 201 : 200) });
  });
  await mount(page, true);
  const readable = page.getByLabel('可读执行日志');
  const group = readable.getByRole('button', { name: /读取文件 20[01] 次/ });
  await group.click();
  await group.focus();
  released = true;
  await expect(group).toContainText('201 次');
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expect(group).toBeFocused();
});

/** 验证流式数据超过200条挂载窗口时，同一连续工具组保持展开和键盘焦点。 */
test('工具与思考交替跨日志窗口保持展开和焦点', async ({ page }) => {
  await environment(page);
  let released = false;
  const rows = Array.from({ length: 201 }, (_, index) => ({
    id: String(index + 1),
    attemptId: 'attempt',
    sequence: index + 1,
    stream: 'stdout',
    data: Buffer.from(
      JSON.stringify({
        type: 'c2k.agent',
        id: `tool-${index}`,
        kind: index % 2 === 0 ? 'tool' : 'thinking',
        title: '读取文件',
        input: `code/file-${index}.ts`,
        text: '',
        state: 'done',
      }) + '\n',
    ).toString('base64'),
    createdAt: '2026-11-30T08:00:00Z',
  }));
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) => {
    const after = Number(new URL(route.request().url()).searchParams.get('after'));
    return route.fulfill({ json: rows.slice(after, released ? 201 : 200) });
  });
  await mount(page, true);
  const readable = page.getByLabel('可读执行日志');
  await expect(readable.locator('.group')).toHaveCount(0);
  await page.waitForTimeout(350);
  const group = readable.getByRole('button', { name: /思考/ }).first();
  await group.click();
  await group.focus();
  released = true;
  await expect(page.getByRole('button', { name: /1 条新消息/ })).toBeVisible();
  await expect(group).toBeFocused();
  await expect(group).toHaveAttribute('aria-expanded', 'true');
});

/** 验证日志搜索、短内容高度、滚动暂停与回到最新；只读取合成事件，不启动真实模型。 */
test('执行日志按内容伸缩，搜索与滚动跟随可恢复', async ({ page }) => {
  await environment(page);
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) =>
    route.fulfill({
      json:
        new URL(route.request().url()).searchParams.get('after') === '0'
          ? [
              {
                id: '1',
                attemptId: 'attempt',
                sequence: 1,
                stream: 'stdout',
                data: Buffer.from(
                  JSON.stringify({
                    type: 'c2k.agent',
                    kind: 'error',
                    state: 'error',
                    id: 'answer',
                    text: '验收目标已完成',
                  }) + '\n',
                ).toString('base64'),
                createdAt: '2026-11-30T08:00:00Z',
              },
            ]
          : [],
    }),
  );
  await mount(page, false);
  const readable = page.getByLabel('可读执行日志');
  await expect(readable).toContainText('验收目标已完成');
  for (const width of [380, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await readable.boundingBox())!.height).toBeLessThan(280);
  }
  const search = page.getByRole('searchbox', { name: '搜索执行日志' });
  await search.fill('不存在的内容');
  await expect(readable).not.toContainText('验收目标已完成');
  await search.fill('验收目标');
  await expect(readable).toContainText('验收目标已完成');
  await expect(readable.locator('mark.selected')).toHaveText('验收目标');
  const follow = page.getByRole('button', { name: '回到最新', exact: true });
  await expect(follow).toBeVisible();
  const position = await follow.boundingBox();
  await follow.hover();
  await expect(page.getByRole('tooltip', { name: '恢复自动跟随' })).toBeVisible();
  expect(await follow.boundingBox()).toEqual(position);
  await page.mouse.move(0, 0);
  expect(await follow.boundingBox()).toEqual(position);
  await follow.click();
  await expect(search).toHaveValue('');
});
/** 验证实际时间线挂载、相邻消息、跨工具边界、全屏、搜索与授权导出。 */
test('阶段时间线合并正文分片并保留工具顺序，支持搜索和导出', async ({ page, context }) => {
  await environment(page);
  await context.grantPermissions(['clipboard-write', 'clipboard-read']);
  const base = Date.now() - 62000;
  const data = [
    '设备已领取任务，正在检查所选CLI与执行配置',
    '正在拉取代码来源并检查已选资料目录',
    '正在准备授权材料并进行安全检查',
    '正在调用所选CLI执行分析，等待Agent输出',
    { id: 'a:message', text: '已定位 **短信发送入口**，正在核对渠道路由' },
    { id: 'a:message', text: '。' },
    ...['SmsController.java', 'SmsService.java', 'ChannelRouter.java'].map((input, n) => ({
      id: String(n),
      kind: 'tool',
      title: '读取文件',
      input,
    })),
    { id: '4', kind: 'tool', title: '读取知识资产', input: 'analysis-plan.yaml', state: 'error' },
    { id: 'a:message', text: '接下来检查供应商切换规则和失败重试机制。' },
    { id: '5', kind: 'tool', title: '搜索内容', input: 'retryPolicy', state: 'running' },
  ];
  const rows = data.map((value, index) => {
    const createdAt = new Date(base + index * 5500).toISOString();
    return {
      id: String(index + 1),
      sequence: index + 1,
      attemptId: 'attempt',
      createdAt,
      stream: typeof value === 'string' ? 'runtime' : 'stdout',
      data: Buffer.from(
        (typeof value === 'string'
          ? `[运行时 ${createdAt}] ${value}`
          : JSON.stringify({
              type: 'c2k.agent',
              kind: 'notice',
              state: 'done',
              text: '',
              ...value,
            })) + '\n',
      ).toString('base64'),
    };
  });
  await page.route('**/api/v1/analyses/log-test/events?after=*', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).searchParams.get('after') === '0' ? rows : [],
    }),
  );
  await mount(page, true);
  await expect(page.locator('.activity-prose strong')).toHaveText('短信发送入口');
  await expect(page.locator('.activity-prose').first()).toContainText('渠道路由。');
  await page.setViewportSize({ width: 1150, height: 1150 });
  await expect(page.locator('.activity-row.stage')).toHaveCount(6);
  await page.locator('.activity').screenshot({ path: '.local/execution-timeline.png' });
  await page.getByRole('button', { name: '全屏', exact: true }).click();
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  await page.getByRole('button', { name: '退出全屏' }).click();
  const search = page.getByRole('searchbox');
  await search.fill('Sms');
  await page.getByRole('button', { name: '下一处' }).click();
  await expect(page.locator('mark.selected').locator('..')).toContainText('SmsService');
  await search.fill('');
  const menu = page.getByRole('button', { name: '更多操作' });
  await menu.click();
  await page.getByText('展开全部').click();
  await expect(page.getByText('SmsController.java', { exact: true })).toBeVisible();
  await menu.click();
  await page.getByText('复制执行记录').click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain('ChannelRouter.java');
  await menu.click();
  const download = page.waitForEvent('download');
  await page.getByText('下载执行记录').click();
  expect((await download).suggestedFilename()).toBe('execution-attempt.txt');
});
