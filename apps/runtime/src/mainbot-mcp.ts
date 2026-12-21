/** Mainbot专属MCP stdio入口；只持有本轮回环能力，不读取设备凭证、平台租约或宿主模型配置。 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  MainbotToolFailure,
  mainbotToolFailureCode,
  mainbotToolFailure,
} from './mainbot-tool-failure.js';
import { readFile } from 'node:fs/promises';
const bridge: unknown = JSON.parse(await readFile(process.argv[2]!, 'utf8'));
if (
  !bridge ||
  typeof bridge !== 'object' ||
  !('url' in bridge) ||
  typeof bridge.url !== 'string' ||
  !('capability' in bridge) ||
  typeof bridge.capability !== 'string' ||
  !/^[A-Za-z0-9_-]{43}$/.test(bridge.capability)
)
  throw new Error('本轮工具桥接无效');
const url = new URL(bridge.url);
if (
  url.protocol !== 'http:' ||
  url.hostname !== '127.0.0.1' ||
  url.pathname !== '/' ||
  url.username ||
  url.password ||
  url.search ||
  url.hash
)
  throw new Error('本轮工具桥接无效');
const authorization = 'Bearer ' + bridge.capability;
/** @param payload 固定目录或工具请求 @returns 当前回环代理JSON；不自动重试有副作用请求 @throws {Error} 回环能力失效、网络或业务失败 */
async function request(payload: object): Promise<Record<string, unknown>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
    credentials: 'omit',
  });
  if (!response.ok) {
    let code: unknown;
    let diagnostic: unknown;
    try {
      const value: unknown = await response.json();
      if (value && typeof value === 'object' && 'error' in value) {
        const error = value.error;
        if (error && typeof error === 'object' && 'code' in error) {
          code = error.code;
          if ('diagnostic' in error) diagnostic = error.diagnostic;
        }
      }
    } catch {
      /* 非契约响应不透传正文。 */
    }
    throw new MainbotToolFailure(mainbotToolFailureCode(code), diagnostic);
  }
  return (await response.json()) as Record<string, unknown>;
}
const server = new Server(
  { name: 'c2k_mainbot', version: '1.0.0' },
  { capabilities: { tools: {} } },
);
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const result = await request({ operation: 'catalog' });
  if (!Array.isArray(result.tools)) throw new Error('工具目录不可用');
  return { tools: result.tools };
});
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    const result = await request({
      operation: 'call',
      name: params.name,
      arguments: params.arguments ?? {},
    });
    if (
      params.name === 'read_uploaded_attachment' &&
      result.result &&
      typeof result.result === 'object' &&
      '_c2kImage' in result.result
    ) {
      const image = result.result._c2kImage;
      if (
        !image ||
        typeof image !== 'object' ||
        !('mimeType' in image) ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(String(image.mimeType)) ||
        !('data' in image) ||
        typeof image.data !== 'string'
      )
        throw new Error('Invalid attachment image');
      return { content: [{ type: 'image', mimeType: String(image.mimeType), data: image.data }] };
    }
    return { content: [{ type: 'text', text: JSON.stringify(result.result) }] };
  } catch (error) {
    const failure = mainbotToolFailure(error);
    return {
      isError: true,
      content: [{ type: 'text', text: `[${failure.code}] ${failure.message}` }],
    };
  }
});
await server.connect(new StdioServerTransport());
