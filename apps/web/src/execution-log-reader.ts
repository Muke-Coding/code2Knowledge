/** Agent日志的只读投影；解析已收集字节，不参与任务执行、授权或原始日志存储。 */
import { formatRuntimeLog } from './execution-log-format';

/** 阅读视图中的语义条目；未知协议仍可展开查看，不执行HTML或工具调用。 */
export interface ExecutionLogItem {
  /** 设备时间，缺失时使用平台接收时间。 */
  at?: number;
  /** 最后一次状态更新的时间。 */
  updated?: number;
  /** 可选本轮用量。 */
  tokens?: number;
  /** 当前解析器内稳定标识，用于流式更新和展开状态。 */
  id: string;
  /** 仅描述已观察到的输出类别，不代表平台任务阶段。 */
  kind: 'runtime' | 'message' | 'thinking' | 'tool' | 'error' | 'notice' | 'plain';
  /** 可读标题，不包含协议UUID。 */
  title: string;
  /** 工具参数的可读摘要；无参数时为空字符串。 */
  input: string;
  /** 完整正文；可为空，长正文由界面折叠展示。 */
  body: string;
  /** 输出本身报告的状态，不替代任务服务端状态。 */
  state: 'running' | 'done' | 'error' | 'none';
}

/** @param value 协议未知值，可为空 @returns 普通对象；数组、空值和原始值返回空对象 */
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** @param value 协议正文或内容块，可为空 @returns 可显示文本；无正文返回空字符串 */
function contentText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .map((part: unknown) => {
      const block = object(part);
      return typeof block.text === 'string'
        ? block.text
        : block.type === 'image'
          ? '[图片内容]'
          : JSON.stringify(part);
    })
    .join('\n');
}

/** @param value 工具输入对象或增量字符串，可为空 @returns 命令、文件或检索参数摘要；其余输入按JSON保留 */
function inputText(value: unknown): string {
  if (typeof value === 'string') {
    try {
      return inputText(JSON.parse(value));
    } catch {
      return value;
    }
  }
  const input = object(value);
  if (Array.isArray(input.files)) return `生成 ${input.files.length} 个产物文件`;
  for (const key of ['command', 'file_path', 'path', 'query', 'pattern']) {
    if (typeof input[key] === 'string') return input[key];
  }
  return Object.keys(input).length ? JSON.stringify(input, null, 2) : '';
}

/** @param text 已解码的终端文本 @returns 去掉终端控制序列的阅读文本；底层存储仍保留全部字节 */
function readableText(text: string): string {
  // 阅读视图不执行终端控制序列；控制序列只从展示文本移除，底层分片字节不变。
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]/g, '')
      .replace(/\r\n/g, '\n')
  );
}

/** 按通道增量解码NDJSON，合并模型增量与最终快照；每次尝试使用独立实例。 */
export class ExecutionLogReader {
  /** 当前分片或设备时间。 */
  private time = 0;
  /** 按首个输出出现的顺序保存条目；修改时替换对象以便React跳过未变条目。 */
  private items: ExecutionLogItem[] = [];
  /** 语义键映射到条目下标，隔离消息、内容块与工具调用。 */
  private indices = new Map<string, number>();
  /** 各输出通道独立保留UTF8尾字节，禁止跨通道拼接。 */
  private decoders = {
    stdout: new TextDecoder(),
    stderr: new TextDecoder(),
    runtime: new TextDecoder(),
  };
  /** NDJSON可能跨多个HTTP页或设备分片，未完成行留在所属通道。 */
  private pending = { stdout: '', stderr: '', runtime: '' };
  /** Claude主会话及子调用当前消息标识，隔离重用的内容块下标。 */
  private messages = new Map<string, string>();
  /** Claude流式内容块到条目的映射，供增量与最终快照共用。 */
  private blocks = new Map<string, string>();
  /** 工具调用ID到条目键的映射，用结果回填相应调用。 */
  private tools = new Map<string, string>();
  /** 工具输入JSON增量，完整参数到达后转换为可读命令。 */
  private inputs = new Map<string, string>();
  /** 已关联最终快照的内容块；Claude可对同一消息逐块发送单元素快照。 */
  private snapshotted = new Set<string>();
  /** 未提供协议ID时的本地唯一序号，不作为服务端任务标识。 */
  private serial = 0;

  /**
   * 接收一个已授权片段；同一实例必须按服务端sequence依次调用。
   * @param stream 片段的原始通道，不为空
   * @param raw 该通道原始字节，允许UTF8及JSON跨片
   * @param received 服务端记录的接收时间，可缺省
   * @returns 无；数据只在当前内存中累积，不发送额外请求
   */
  push(stream: 'stdout' | 'stderr' | 'runtime', raw: Uint8Array, received?: string): void {
    const receivedTime = Date.parse(received ?? '') || 0;
    this.time = receivedTime;
    this.pending[stream] += this.decoders[stream].decode(raw, { stream: true });
    const lines = this.pending[stream].split('\n');
    this.pending[stream] = lines.pop() ?? '';
    for (const line of lines) {
      this.time = receivedTime;
      this.line(stream, line.replace(/\r$/, ''));
    }
  }

  /** @returns 当前条目的只读快照；尚未换行的普通文本也可见，未完成JSON留待后续分片 */
  snapshot(): ExecutionLogItem[] {
    const items = this.items.slice();
    for (const stream of ['stdout', 'stderr'] as const) {
      const tail = this.pending[stream];
      if (tail && !tail.trimStart().startsWith('{'))
        items.push({
          id: `pending-${stream}`,
          kind: 'plain',
          title: stream === 'stderr' ? '标准错误输出' : 'Agent 输出',
          input: '',
          body: readableText(tail),
          state: 'none',
        });
    }
    return items;
  }

  /** @returns 仅在终态且日志已排空后刷新残留字节；截断JSON按普通输出保留，不猜测执行成功 */
  finish(): void {
    for (const stream of ['stdout', 'stderr', 'runtime'] as const) {
      this.pending[stream] += this.decoders[stream].decode();
      if (this.pending[stream]) this.line(stream, this.pending[stream]);
      this.pending[stream] = '';
    }
    // 任务终态不等于每个工具成功；未收到结束事件的条目只停止动画，不伪造完成。
    this.items = this.items.map((item) =>
      item.state === 'running' ? { ...item, state: 'none' } : item,
    );
  }

  /** @param key 当前语义条目键 @param patch 本次观察到的字段 @returns 条目稳定键；未提供字段保留旧值 */
  private put(key: string, patch: Partial<Omit<ExecutionLogItem, 'id'>>): string {
    if (this.time) patch.updated = this.time;
    const index = this.indices.get(key);
    if (index !== undefined) this.items[index] = { ...this.items[index]!, ...patch };
    else {
      this.indices.set(key, this.items.length);
      this.items.push({
        id: key,
        ...(this.time ? { at: this.time } : {}),
        kind: 'plain',
        title: '',
        input: '',
        body: '',
        state: 'none',
        ...patch,
      });
    }
    return key;
  }

  /** @param key 已存在或将创建的条目键 @param text 当前文本增量，允许为空 @returns 无；仅追加正文 */
  private append(key: string, text: string): void {
    const index = this.indices.get(key);
    this.put(key, { body: (index === undefined ? '' : this.items[index]!.body) + text });
  }

  /** @param stream 已解码文本的所属通道 @param line 一条完整行，可能为空 @returns 无；未知结构按可展开原文保留 */
  private line(stream: 'stdout' | 'stderr' | 'runtime', line: string): void {
    if (stream === 'runtime') {
      if (!line.trim()) return;
      this.time = Date.parse(line.match(/^\[运行时 ([^\]]+)\]/)?.[1] ?? '') || this.time;
      const formatted = new TextDecoder().decode(formatRuntimeLog(new TextEncoder().encode(line)));
      this.put(`runtime-${++this.serial}`, { kind: 'runtime', title: formatted });
      return;
    }
    if (stream === 'stdout' && line.trimStart().startsWith('{')) {
      try {
        const event = object(JSON.parse(line));
        if (this.event(event)) return;
      } catch {
        // CLI普通文本、截断JSON或未知协议均保留，解析失败不能影响原始日志恢复。
      }
    }
    const last = this.items.at(-1);
    const title = stream === 'stderr' ? '标准错误输出' : 'Agent 输出';
    if (last?.kind === 'plain' && last.title === title)
      this.append(last.id, `\n${readableText(line)}`);
    else if (line)
      this.put(`plain-${++this.serial}`, { kind: 'plain', title, body: readableText(line) });
  }

  /** @param event 一条已解析协议对象 @returns 已识别时true；false表示完整保留未知事件正文 */
  private event(event: Record<string, unknown>): boolean {
    const type = event.type;
    if (type === 'c2k.agent') {
      if (
        typeof event.id !== 'string' ||
        typeof event.text !== 'string' ||
        !['thinking', 'tool', 'notice', 'error'].includes(String(event.kind)) ||
        !['running', 'done', 'error'].includes(String(event.state))
      )
        return true;
      const kind = event.kind as ExecutionLogItem['kind'];
      this.time = Date.parse(typeof event.at === 'string' ? event.at : '') || this.time;
      const key = 'session-' + event.id;
      if (
        kind === 'notice' &&
        event.id.endsWith(':usage') &&
        typeof event.tokens === 'number' &&
        Number.isSafeInteger(event.tokens) &&
        event.tokens >= 0
      ) {
        this.put(key, { kind, tokens: event.tokens });
        return true;
      }
      if (kind === 'notice' && event.id.endsWith(':message')) {
        const last = this.items.at(-1);
        if (last?.kind === 'message' && last.id.startsWith(key + '#'))
          this.append(last.id, event.text);
        else
          this.put(key + '#' + ++this.serial, {
            kind: 'message',
            title: 'Agent',
            body: event.text,
          });
        return true;
      }
      this.put(key, {
        kind,
        ...(kind === 'tool' && typeof event.input === 'string' ? { input: event.input } : {}),
        title:
          kind === 'thinking'
            ? '思考'
            : kind === 'error'
              ? 'Agent 错误'
              : kind === 'tool'
                ? typeof event.title === 'string'
                  ? event.title
                  : this.items[this.indices.get(key) ?? -1]?.title || '工具'
                : event.text || this.items[this.indices.get(key) ?? -1]?.title || 'Agent 会话',
        state: event.state as ExecutionLogItem['state'],
      });
      if (kind !== 'notice' && !(kind === 'tool' && typeof event.title === 'string'))
        this.append(key, event.text);
      return true;
    }
    if (type === 'stream_event')
      return this.claudeStream(object(event.event), String(event.parent_tool_use_id ?? 'main'));
    if (type === 'assistant' || type === 'user') {
      const message = object(event.message);
      const scope = String(event.parent_tool_use_id ?? 'main');
      const messageId = String(
        message.id ?? this.messages.get(scope) ?? `message-${++this.serial}`,
      );
      if (Array.isArray(message.content)) {
        message.content.forEach((value: unknown, index: number) => {
          const block = object(value);
          const key = this.snapshotKey(block, `${scope}:${messageId}:`, index);
          this.claudeBlock(block, key, true);
          this.snapshotted.add(key);
        });
        return true;
      }
      return false;
    }
    if (type === 'system') {
      if (event.subtype === 'thinking_tokens') return true;
      if (event.subtype === 'stderr_diagnostic') {
        this.put(`stderr-${++this.serial}`, {
          kind: 'notice',
          title: 'CLI 标准错误输出已保留在设备诊断日志',
        });
        return true;
      }
      if (event.subtype === 'diagnostic') {
        this.put(`diagnostic-${++this.serial}`, {
          kind: 'notice',
          title: '未适配的 CLI 事件已保留在设备诊断日志',
        });
        return true;
      }
      if (event.subtype === 'init') {
        this.put(`init-${++this.serial}`, { kind: 'notice', title: 'Agent 会话已初始化' });
        return true;
      }
      if (
        event.subtype === 'status' &&
        ['retrying', 'compacting', 'requesting'].includes(String(event.status))
      ) {
        this.put(`status-${++this.serial}`, {
          kind: 'notice',
          title:
            event.status === 'retrying'
              ? '模型请求正在重试'
              : event.status === 'requesting'
                ? '正在请求模型'
                : 'Agent 正在整理上下文',
        });
        return true;
      }
      if (event.subtype === 'status' && event.status === null) return true;
      this.put(`system-${++this.serial}`, {
        kind: 'plain',
        title: '其他事件',
        body: JSON.stringify(event, null, 2),
      });
      return true;
    }
    if (typeof type === 'string' && type.startsWith('item.')) return this.codexItem(event);
    if (type === 'thread.started' || type === 'turn.started') return true;
    if (type === 'turn.completed') {
      this.put(`turn-${++this.serial}`, { kind: 'notice', title: 'Agent 本轮输出完成' });
      return true;
    }
    if (type === 'error' || type === 'turn.failed') {
      this.put(`error-${++this.serial}`, {
        kind: 'error',
        title: 'Agent 执行错误',
        state: 'error',
        body:
          contentText(object(event.error).message ?? event.message) ||
          JSON.stringify(event, null, 2),
      });
      return true;
    }
    if (type === 'result') {
      const failed =
        event.is_error === true ||
        (typeof event.subtype === 'string' && event.subtype.startsWith('error'));
      this.put(`result-${++this.serial}`, {
        kind: failed ? 'error' : 'notice',
        title: failed ? 'Agent 执行失败' : 'Agent 输出完成',
        state: failed ? 'error' : 'none',
        body: failed ? contentText(event.result ?? event.errors) : '',
      });
      if (failed) return true;
      if (event.structured_output)
        this.put(`assets-${this.serial}`, {
          kind: 'message',
          title: '结构化产物',
          body: JSON.stringify(event.structured_output, null, 2),
          state: 'done',
        });
      else if (
        typeof event.result === 'string' &&
        !this.items.some((item) => item.kind === 'message' && item.body === event.result)
      )
        this.put(`answer-${this.serial}`, {
          kind: 'message',
          title: 'Agent 回答',
          body: event.result,
          state: 'done',
        });
      return true;
    }
    // OpenCode的run --format json按part发送正文与工具状态；未知类型交回原文入口。
    if (type === 'text' || type === 'reasoning' || type === 'tool_use') {
      const part = object(event.part);
      const key = `part-${String(part.id ?? ++this.serial)}`;
      const state = object(part.state);
      this.put(key, {
        kind: type === 'text' ? 'message' : type === 'reasoning' ? 'thinking' : 'tool',
        title:
          type === 'text'
            ? 'Agent 回答'
            : type === 'reasoning'
              ? '思考'
              : String(part.tool ?? '工具调用'),
        input: inputText(state.input),
        body: contentText(part.text ?? state.output ?? state.error),
        state:
          state.status === 'error'
            ? 'error'
            : state.status === 'running'
              ? 'running'
              : type === 'tool_use' && state.status !== 'completed'
                ? 'none'
                : 'done',
      });
      return true;
    }
    if (type === 'step_start') return true;
    if (type === 'step_finish') {
      this.put(`step-${++this.serial}`, { kind: 'notice', title: 'Agent 本轮输出完成' });
      return true;
    }
    if (typeof type === 'string') {
      this.put(`unknown-${++this.serial}`, {
        kind: 'plain',
        title: '其他事件',
        body: JSON.stringify(event, null, 2),
      });
      return true;
    }
    return false;
  }

  /** @param event Claude流式事件 @param scope 主会话或父工具ID @returns 是否识别；未知事件不静默丢弃 */
  private claudeStream(event: Record<string, unknown>, scope: string): boolean {
    if (event.type === 'message_start') {
      this.messages.set(scope, String(object(event.message).id ?? ++this.serial));
      return true;
    }
    const message = this.messages.get(scope) ?? 'current';
    const block = `${scope}:${message}:${String(event.index ?? 0)}`;
    if (event.type === 'content_block_start') {
      this.claudeBlock(object(event.content_block), block, false);
      return true;
    }
    let key = this.blocks.get(block);
    // 重连历史或CLI异常可能缺少起始块；只恢复协议明确的正文类别，不将增量JSON当普通日志堆叠。
    if (event.type === 'content_block_delta' && !key) {
      const delta = object(event.delta);
      if (delta.type === 'signature_delta') return true;
      const kind =
        delta.type === 'text_delta'
          ? 'message'
          : delta.type === 'thinking_delta'
            ? 'thinking'
            : delta.type === 'input_json_delta'
              ? 'tool'
              : null;
      if (kind) {
        key = block;
        this.blocks.set(block, key);
        this.put(key, {
          kind,
          title: kind === 'message' ? 'Agent 回答' : kind === 'thinking' ? '思考' : '生成工具参数',
          state: 'running',
        });
      }
    }
    if (event.type === 'content_block_delta' && key) {
      const delta = object(event.delta);
      if (delta.type === 'text_delta' || delta.type === 'thinking_delta') {
        this.append(key, contentText(delta.text ?? delta.thinking));
        return true;
      }
      if (delta.type === 'input_json_delta') {
        const input = (this.inputs.get(key) ?? '') + contentText(delta.partial_json);
        this.inputs.set(key, input);
        const position = this.indices.get(key);
        const structured = position !== undefined && this.items[position]!.title === '生成产物';
        this.put(key, {
          input: structured ? '正在生成产物' : inputText(input),
          ...(structured ? { body: input } : {}),
        });
        return true;
      }
      if (delta.type === 'signature_delta') return true;
      return false;
    }
    if (event.type === 'content_block_stop' && key) {
      const index = this.indices.get(key);
      if (index !== undefined && this.items[index]!.kind !== 'tool')
        this.put(key, { state: 'done' });
      return true;
    }
    return event.type === 'message_delta' || event.type === 'message_stop';
  }

  /**
   * 按工具ID或已开始的同类内容块关联快照，不能将单元素快照的数组下标当流式index。
   * @param block 最终快照内容块，不为空
   * @param prefix 当前父调用与消息ID组成的前缀
   * @param index 当前快照中的位置；仅在没有流式块时用于区分本次快照
   * @returns 已存在的流式块键或新的快照键，重复快照优先复用已匹配正文
   */
  private snapshotKey(block: Record<string, unknown>, prefix: string, index: number): string {
    if (block.type === 'tool_use') {
      const tool = this.tools.get(String(block.id));
      if (tool) return tool;
      // 起始块缺失时工具ID尚未出现；最终快照只认领同消息、完整参数吻合的临时块。
      const recovered = [...this.blocks.entries()].find(([candidate, key]) => {
        if (!candidate.startsWith(prefix)) return false;
        const position = this.indices.get(key);
        if (position === undefined || this.items[position]!.title !== '生成工具参数') return false;
        try {
          return (
            JSON.stringify(JSON.parse(this.inputs.get(key) ?? 'null')) ===
            JSON.stringify(block.input)
          );
        } catch {
          return false;
        }
      });
      if (recovered) return recovered[0];
    }
    const kind = block.type === 'text' ? 'message' : block.type === 'thinking' ? 'thinking' : '';
    const body = contentText(block.text ?? block.thinking);
    const candidates = [...this.blocks.entries()].filter(([key, value]) => {
      const position = this.indices.get(value);
      return (
        key.startsWith(prefix) && position !== undefined && this.items[position]!.kind === kind
      );
    });
    const unseen = candidates.filter(([key]) => !this.snapshotted.has(key));
    const match =
      unseen.find(([, key]) => this.items[this.indices.get(key)!]!.body === body) ??
      unseen[0] ??
      candidates.find(([, key]) => this.items[this.indices.get(key)!]!.body === body);
    return match?.[0] ?? `${prefix}snapshot-${index}-${++this.serial}`;
  }

  /** @param block Claude正文或工具块 @param blockKey 消息与下标组成的唯一键 @param snapshot 是否为最终快照 @returns 无；快照替换增量正文以避免重复 */
  private claudeBlock(block: Record<string, unknown>, blockKey: string, snapshot: boolean): void {
    if (block.type === 'tool_result') {
      const key = this.tools.get(String(block.tool_use_id));
      this.put(key ?? `tool-result-${++this.serial}`, {
        kind: 'tool',
        ...(key ? {} : { title: '工具结果' }),
        body: contentText(block.content),
        state: block.is_error === true ? 'error' : 'done',
      });
      return;
    }
    if (block.type !== 'text' && block.type !== 'thinking' && block.type !== 'tool_use') {
      this.put(`block-${++this.serial}`, {
        kind: 'plain',
        title: '其他内容',
        body: JSON.stringify(block, null, 2),
      });
      return;
    }
    const key =
      (block.type === 'tool_use' ? this.tools.get(String(block.id)) : undefined) ??
      this.blocks.get(blockKey) ??
      blockKey;
    this.blocks.set(blockKey, key);
    if (block.type === 'tool_use') {
      this.tools.set(String(block.id), key);
      this.put(key, {
        kind: 'tool',
        title: block.name === 'StructuredOutput' ? '生成产物' : String(block.name ?? '工具调用'),
        input:
          block.name === 'StructuredOutput' && typeof object(block.input).summary === 'string'
            ? String(object(block.input).summary)
            : inputText(block.input),
        ...(block.name === 'StructuredOutput'
          ? {
              body:
                typeof object(block.input).summary === 'string'
                  ? ''
                  : JSON.stringify(block.input, null, 2),
            }
          : {}),
      });
      const position = this.indices.get(key);
      if (!snapshot || (position !== undefined && this.items[position]!.state === 'none'))
        this.put(key, { state: 'running' });
    } else
      this.put(key, {
        kind: block.type === 'thinking' ? 'thinking' : 'message',
        title: block.type === 'thinking' ? '思考' : 'Agent 回答',
        body: contentText(block.text ?? block.thinking),
        state: snapshot ? 'done' : 'running',
      });
  }

  /** @param event Codex条目开始、更新或完成事件 @returns 是否识别条目；无效对象交回原文展示 */
  private codexItem(event: Record<string, unknown>): boolean {
    const item = object(event.item);
    if (!['item.started', 'item.updated', 'item.completed'].includes(String(event.type)))
      return false;
    if (
      ![
        'agent_message',
        'reasoning',
        'error',
        'command_execution',
        'mcp_tool_call',
        'file_change',
        'web_search',
        'todo_list',
      ].includes(String(item.type))
    )
      return false;
    const key = `codex-${String(item.id ?? ++this.serial)}`;
    const completed = event.type === 'item.completed';
    const failed =
      item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0);
    const kind =
      item.type === 'agent_message'
        ? 'message'
        : item.type === 'reasoning'
          ? 'thinking'
          : item.type === 'error'
            ? 'error'
            : 'tool';
    let title =
      kind === 'message'
        ? 'Agent 回答'
        : kind === 'thinking'
          ? '思考'
          : kind === 'error'
            ? 'Agent 提示'
            : item.type === 'command_execution'
              ? 'Bash'
              : String(item.tool ?? item.type);
    let body =
      contentText(
        item.text ?? item.message ?? item.aggregated_output ?? object(item.result).content,
      ) || (item.error ? JSON.stringify(item.error, null, 2) : '');
    let input = inputText(item.command ?? item.arguments);
    if (item.type === 'file_change') {
      title = '文件变更';
      body = JSON.stringify(item.changes ?? [], null, 2);
    }
    if (item.type === 'web_search') {
      title = '网页检索';
      input = contentText(item.query);
      body = item.action ? JSON.stringify(item.action, null, 2) : '';
    }
    if (item.type === 'todo_list') {
      title = '任务清单';
      body = JSON.stringify(item.items ?? [], null, 2);
    }
    if (item.type === 'mcp_tool_call')
      title = `${String(item.server ?? 'MCP')}/${String(item.tool ?? '工具调用')}`;
    this.put(key, {
      kind,
      title,
      input,
      body,
      state: failed || kind === 'error' ? 'error' : completed ? 'done' : 'running',
    });
    return true;
  }
}
