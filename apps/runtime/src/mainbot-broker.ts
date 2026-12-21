/** Mainbot专属回环MCP代理；模型仅持有本轮短期能力，设备Bearer与平台租约不进入子进程。 */
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { mainbotToolFailure, MainbotToolFailure } from './mainbot-tool-failure.js';
import type { MainbotToolDefinition } from './mainbot-connection.js';
/** 执行器持有的短期代理生命周期。 */
export interface MainbotBroker {
  /** 只含回环地址和短期能力的私有清单路径。 */
  manifest: string;
  /** @returns 撤销能力、关闭全部连接并删除清单 */
  close(): Promise<void>;
}
/** @param received HTTP身份字段 @param expected 本轮短期随机能力 @returns 固定时间比较匹配，不接受Cookie或查询参数身份 */
function authenticated(received: string | undefined, expected: string): boolean {
  if (!received || received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}
/**
 * 建立只对当前轮次有效的随机回环端口；工具名必须来自固定目录，所有外部操作仍由父协调器鉴权。
 * @param directory 本轮私有目录，不能为源码根
 * @param tools 已验证的固定平台和设备工具
 * @param invoke 当前轮次受控回调，不接收URL或宿主命令
 * @param signal 撤销、取消或设备停止信号
 * @returns 回环服务及清单，结束必须close
 * @throws {Error} 绑定、清单写入或取消失败
 */
export async function startMainbotBroker(
  directory: string,
  tools: MainbotToolDefinition[],
  invoke: (name: string, args: Record<string, unknown>) => Promise<unknown>,
  signal: AbortSignal,
): Promise<MainbotBroker> {
  signal.throwIfAborted();
  const capability = randomBytes(32).toString('base64url');
  const names = new Set(tools.map((tool) => tool.name));
  const server = createServer((request, response) => {
    void (async () => {
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      if (
        signal.aborted ||
        !authenticated(request.headers.authorization, 'Bearer ' + capability) ||
        request.method !== 'POST' ||
        request.url !== '/'
      ) {
        response.writeHead(403).end(JSON.stringify({ error: { code: 'TOOL_AUTH' } }));
        return;
      }
      const chunks: Buffer[] = [];
      let length = 0;
      for await (const chunk of request) {
        length += Buffer.byteLength(chunk);
        if (length > 1024 * 1024) {
          response.writeHead(413).end('{}');
          return;
        }
        chunks.push(Buffer.from(chunk));
      }
      const input: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!input || typeof input !== 'object' || !('operation' in input))
        throw new MainbotToolFailure('TOOL_ARGUMENTS');
      if (input.operation === 'catalog') {
        response.end(JSON.stringify({ tools }));
        return;
      }
      if (
        input.operation !== 'call' ||
        !('name' in input) ||
        typeof input.name !== 'string' ||
        !names.has(input.name) ||
        !('arguments' in input) ||
        !input.arguments ||
        typeof input.arguments !== 'object' ||
        Array.isArray(input.arguments)
      )
        throw new MainbotToolFailure('TOOL_ARGUMENTS');
      const result = await invoke(input.name, input.arguments as Record<string, unknown>);
      signal.throwIfAborted();
      response.end(JSON.stringify({ result }));
    })().catch((error: unknown) => {
      if (!response.headersSent) response.writeHead(400);
      const failure = mainbotToolFailure(error, signal.aborted);
      response.end(
        JSON.stringify({
          error: { code: failure.code, message: failure.message, diagnostic: failure.diagnostic },
        }),
      );
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('工具桥接启动失败');
  }
  const manifest = join(directory, 'mainbot-bridge.json');
  try {
    await writeFile(
      manifest,
      JSON.stringify({ url: `http://127.0.0.1:${address.port}/`, capability }),
      { mode: 0o600, flag: 'wx' },
    );
  } catch (error) {
    server.close();
    throw error;
  }
  /** @returns 立即撤销活动回环连接，不终止不相关进程 */
  function cancel(): void {
    server.closeAllConnections();
    server.close();
  }
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  return {
    manifest,
    /** @returns 撤销本轮能力并清理私有清单，不保留访问凭证 */
    async close() {
      signal.removeEventListener('abort', cancel);
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(manifest, { force: true });
    },
  };
}
