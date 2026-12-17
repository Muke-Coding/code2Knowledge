/** ACP到Mainbot持久化事件投影；工具更新追加真实终态，使用不含参数的固定名称和不透明关联ID。 */
import { createHash, randomUUID } from 'node:crypto';
import type { AgentSessionEvent } from './acp-session.js';
/** 单次不可变上传事件，工具生命周期由toolCallId关联，重试复用事件UUID。 */
export interface MainbotRuntimeEvent {
  /** 本次状态或正文分片的幂等UUID。 */
  id: string;
  /** 面向平台的事件类别。 */
  kind: 'message' | 'thinking' | 'tool' | 'error';
  /** 模型正文或已规范化工具名称，不包含工具参数。 */
  content: string;
  /** 当前工具目录中的规范名称或固定通用标题。 */
  toolName: string;
  /** 同次工具调用的不可逆关联标识，非工具为空。 */
  toolCallId: string;
  /** ACP实际报告的当前状态，不根据整轮结束推断。 */
  state: 'running' | 'done' | 'error';
}
/** @param text UTF8正文 @returns 不切断Unicode码点的4KiB传输窗口，不限制累计长度 */
function chunks(text: string): string[] {
  const result: string[] = [];
  let value = '',
    size = 0;
  for (const point of text) {
    const bytes = Buffer.byteLength(point);
    if (size + bytes > 4096) {
      result.push(value);
      value = '';
      size = 0;
    }
    value += point;
    size += bytes;
  }
  if (value) result.push(value);
  return result;
}
/** 当前Mainbot轮次的投影器；只缓存工具状态，不缓存正文、参数或结果。 */
export class MainbotEvents {
  /** 当前目录白名单，模型提供的未知标题不能直接展示。 */
  private readonly names: Set<string>;
  /** 同次调用已观察的规范名称和状态。 */
  private readonly tools = new Map<
    string,
    {
      /** 当前工具规范名。 */ name: string;
      /** ACP已观察状态。 */ state: AgentSessionEvent['state'];
    }
  >();
  /** @param names 本轮平台与设备只读工具名称 */
  constructor(names: string[]) {
    this.names = new Set(names);
  }
  /** @param value ACP提供的工具标题或工具名 @returns 当前目录规范名；未知名称丢弃，避免工具参数混入标题 */
  private name(value: string | undefined): string | undefined {
    const match = /^(?:mcp__c2k_mainbot__|c2k_mainbot[.:/])?([a-z][a-z0-9_]{0,80})$/.exec(
      value ?? '',
    );
    return match && this.names.has(match[1]!) ? match[1] : undefined;
  }
  /** @param event 规范ACP增量或工具状态 @returns 可持久化不可变事件；空正文工具终态仍正确追加 */
  project(event: AgentSessionEvent): MainbotRuntimeEvent[] {
    if (event.tokens !== undefined || (event.kind === 'notice' && event.id.endsWith(':session')))
      return [];
    if (event.kind === 'tool') {
      const previous = this.tools.get(event.id);
      const name = this.name(event.title) ?? this.name(event.text) ?? previous?.name ?? '工具调用';
      const state =
        previous && previous.state !== 'running' && event.state === 'running'
          ? previous.state
          : event.state;
      if (previous?.name === name && previous.state === state) return [];
      this.tools.set(event.id, { name, state });
      return [
        {
          id: randomUUID(),
          kind: 'tool',
          content: name,
          toolName: name,
          toolCallId: createHash('sha256').update(event.id).digest('hex'),
          state,
        },
      ];
    }
    return chunks(event.text).map((content) => ({
      id: randomUUID(),
      kind: event.kind === 'notice' ? 'message' : event.kind,
      content,
      toolName: '',
      toolCallId: '',
      state: event.state,
    }));
  }
}
