/** 浏览器全链路的真实Claude ACP回环模型；只处理合成仓库模板，禁止用于真实模型或客户资料。 */
import { createServer } from 'node:http';
/** 合成Claude ACP身份与回收入口；凭证仅是无权限测试标记，不代表真实模型账号。 */
export interface AcpLoopback {
  /** 已安装Claude CLI绝对路径。 */
  executable: string;
  /** 实测数字版本，用于任务固定版本校验。 */
  version: string;
  /** 回环HTTP端点。 */
  endpoint: string;
  /** 回环请求数，证明模型请求确实经过本夹具。 */
  requests: () => number;
  /** 关闭本夹具端口，不触碰其他本机服务。 */
  close: () => Promise<void>;
}
/** 回环请求最小投影，不保存认证或完整请求。 */
interface LoopbackRequest {
  /** 宿主工具声明，应为空。 */
  tools?: unknown[];
  /** 合成模型消息树。 */
  messages: unknown[];
}
/** 共享内核传给合成模型的任务封套。 */
interface LoopbackTask {
  /** 两仓库与两份资料的锁定来源。 */
  sourceContext: LoopbackSources;
  /** 待填充的固定模板。 */
  templates: LoopbackTemplate[];
}
/** 合成来源集合，不解析客户来源。 */
interface LoopbackSources {
  /** 固定四项的合成来源。 */
  sources: unknown[];
}
/** 共享内核产物模板的最小字段。 */
interface LoopbackTemplate {
  /** 产物相对路径。 */
  path: string;
  /** 待填充业务内容。 */
  content: string;
}
/** @param value 合成模型消息树 @returns 文本块原文，保留JSON转义以便解析模板，不读取其他字段 */
function messageText(value: unknown): string {
  if (Array.isArray(value)) return value.map(messageText).join('\n');
  if (!value || typeof value !== 'object') return '';
  const data = value as Record<string, unknown>;
  if (typeof data.text === 'string') return data.text;
  return Object.values(data).map(messageText).join('\n');
}
/**
 * 创建仅合成资料的回环模型，真实适配器和CLI仍按正式路径执行。
 * @param modelCalled 观察到合成材料后的本机回调，不接收正文或凭证
 * @returns 回环端点与关闭句柄；调用者必须finally关闭
 * @throws {Error} CLI未安装、端口失败、输入不是合成任务或出现宿主工具声明
 */
export async function claudeAcpLoopback(modelCalled: () => void): Promise<AcpLoopback> {
  const { findAgentCommand, agentVersion } = await import(
    '../apps/runtime/dist/agent-discovery.js'
  );
  const executable = findAgentCommand('claude');
  if (!executable) throw new Error('ACP验收需要预装Claude CLI');
  let requests = 0;
  const server = createServer((request, response) => {
    // 只在测试进程内处理已生成的合成材料；失败不向控制台打印请求。
    void (async () => {
      let body = '';
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 1048576) throw new Error('合成请求超限');
      }
      if (request.url?.includes('count_tokens')) {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end('{"input_tokens":10}');
        return;
      }
      if (!request.url?.startsWith('/v1/messages')) {
        response.writeHead(404);
        response.end('{}');
        return;
      }
      const input = JSON.parse(body) as LoopbackRequest;
      if (input.tools?.length) throw new Error('ACP不应声明宿主工具');
      const prompt = messageText(input.messages);
      const start = prompt.indexOf('{"product":'),
        end = prompt.indexOf('\nSkill固定规范：');
      const task = JSON.parse(prompt.slice(start, end)) as LoopbackTask;
      if (
        task.sourceContext.sources.length !== 4 ||
        !prompt.includes('合成PRD') ||
        !prompt.includes('合成ERD')
      )
        throw new Error('必须使用双仓库合成资料');
      const files = task.templates.map((file) => ({
        ...file,
        content: file.content
          .replaceAll('需补充', '合成结果，业务未验证')
          .replaceAll('尚未分析', '未验收业务语义')
          .replace(
            /(preconditions|steps|data_changes|async_events|failures|compensation): \[\]/g,
            '$1: [合成场景未验证]',
          ),
      }));
      requests++;
      modelCalled();
      await new Promise<void>((resolve) => setTimeout(resolve, 5000));
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const text = JSON.stringify({ files });
      /** @param type 固定Anthropic事件类型 @param value 合成载荷 @returns 写入单个SSE事件，不记录请求 */
      function event(type: string, value: object): void {
        response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...value })}\n\n`);
      }
      event('message_start', {
        message: {
          id: 'msg_synthetic',
          type: 'message',
          role: 'assistant',
          model: 'claude-sonnet-4-6',
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        },
      });
      event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      event('content_block_delta', { index: 0, delta: { type: 'text_delta', text } });
      event('content_block_stop', { index: 0 });
      event('message_delta', {
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 10 },
      });
      event('message_stop', {});
      response.end();
    })().catch(() => {
      response.writeHead(500);
      response.end(
        '{"error":{"type":"invalid_request_error","message":"Synthetic fixture rejected"}}',
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('回环端口未建立');
  const version = await agentVersion(executable, process.cwd());
  return {
    executable,
    version,
    endpoint: `http://127.0.0.1:${address.port}`,
    requests: () => requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
