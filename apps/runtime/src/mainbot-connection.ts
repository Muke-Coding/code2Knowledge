/** Mainbot设备专用HTTP协议；设备凭证和租约只在父进程持有，固定路径且逐次校验响应。 */
import { parsePlatform, type MainbotLease, type MainbotToolResult } from '@c2k/contracts';
import type { StoredDevice } from './store.js';
import { ConnectionFailure, serverOrigin } from './connection.js';
/** 受信平台提供的工具声明；不能指定可执行文件、URL或宿主能力。 */
export interface MainbotToolDefinition {
  /** 固定工具标识，仅允许小写字母和下划线。 */
  name: string;
  /** 给模型的职责与参数说明。 */
  description: string;
  /** JSON Schema对象，不代表已获得执行权限。 */
  inputSchema: {
    /** MCP要求的对象类型。 */ type: 'object';
    /** 其余白名单契约字段。 */ [key: string]: unknown;
  };
}
/**
 * 发送Mainbot固定设备请求，禁止重定向、Cookie与凭证出现在错误中。
 * @param device 当前私有设备身份，只在父协调器使用
 * @param suffix 固定调用方构造的Mainbot子路径
 * @param payload 已校验输入，不接收外部URL
 * @returns 已解码JSON；调用者必须解析公开契约
 * @throws {ConnectionFailure} 网络、单次HTTP预算、状态或响应无效
 */
export async function mainbotRequest(
  device: StoredDevice,
  suffix: string,
  payload: object,
): Promise<unknown> {
  if (
    !/^\/(?:claim|turns\/[a-f0-9-]{36}\/(?:renew|events|tools|complete|catalog|attachments\/[a-f0-9-]{36}))$/.test(
      suffix,
    )
  )
    throw new ConnectionFailure(0);
  try {
    const response = await fetch(
      new URL('/runtime/v1/mainbot' + suffix, serverOrigin(device.server)),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${device.token}`,
          'Content-Type': 'application/json',
          'X-C2K-Mainbot-Version': '2',
        },
        redirect: 'error',
        credentials: 'omit',
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(payload),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      throw new ConnectionFailure(response.status);
    }
    if (!response.body) throw new ConnectionFailure(0);
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      while (true) {
        const value = await reader.read();
        if (value.done) break;
        size += value.value.byteLength;
        // 单个工具页面的传输保护；不是累计任务、日志或会话额度。
        if (size > 16 * 1024 * 1024) throw new ConnectionFailure(0);
        chunks.push(value.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  } catch (error) {
    if (error instanceof ConnectionFailure) throw error;
    throw new ConnectionFailure(0);
  }
}
/** @param device 本机设备身份 @returns 一个当前设备可领取轮次；旧平台404视为未启用，不影响原逆向任务 @throws {ConnectionFailure} 其他网络或凭证错误 */
export async function claimMainbot(device: StoredDevice): Promise<MainbotLease | null> {
  try {
    return parsePlatform('MainbotLease', await mainbotRequest(device, '/claim', {}));
  } catch (error) {
    if (error instanceof ConnectionFailure && error.status === 404) return null;
    throw error;
  }
}
/** @param device 本机设备身份 @param lease 当前独占轮次 @param operation 固定操作名 @param payload 无凭证附加字段 @returns 平台当前轮次有效性 @throws {ConnectionFailure} 失败不隐式执行或重试模型 */
export async function mainbotAck(
  device: StoredDevice,
  lease: MainbotLease,
  operation: 'renew' | 'events' | 'complete',
  payload: object = {},
): Promise<boolean> {
  return parsePlatform(
    'MainbotAck',
    await mainbotRequest(device, `/turns/${lease.turnId}/${operation}`, {
      ...payload,
      claimToken: lease.claimToken,
    }),
  ).valid;
}
/** @param device 本机设备身份 @param lease 当前独占轮次 @returns 当前受权工具目录，所有字段重新验证 @throws {ConnectionFailure} 平台目录异常或不含工具时拒绝 */
export async function mainbotCatalog(
  device: StoredDevice,
  lease: MainbotLease,
): Promise<MainbotToolDefinition[]> {
  const value = await mainbotRequest(device, `/turns/${lease.turnId}/catalog`, {
    claimToken: lease.claimToken,
  });
  if (!value || typeof value !== 'object' || !('tools' in value) || !Array.isArray(value.tools))
    throw new ConnectionFailure(0);
  const names = new Set<string>();
  for (const tool of value.tools) {
    if (
      !tool ||
      typeof tool !== 'object' ||
      typeof tool.name !== 'string' ||
      !/^[a-z][a-z_]{0,79}$/.test(tool.name) ||
      names.has(tool.name) ||
      typeof tool.description !== 'string' ||
      !tool.inputSchema ||
      tool.inputSchema.type !== 'object'
    )
      throw new ConnectionFailure(0);
    names.add(tool.name);
  }
  return value.tools as MainbotToolDefinition[];
}
/** @param device 本机设备身份 @param lease 当前独占轮次 @param id 稳定调用UUID，重传保持一致 @param name 受控工具名称 @param args 工具参数，不接受URL或命令代理 @returns 当前权限重新校验后的业务响应；PENDING不代表写入完成 @throws {ConnectionFailure} 网络或租约失败 */
export async function callMainbotTool(
  device: StoredDevice,
  lease: MainbotLease,
  id: string,
  name: string,
  args: Record<string, unknown>,
): Promise<MainbotToolResult> {
  return parsePlatform(
    'MainbotToolResult',
    await mainbotRequest(device, `/turns/${lease.turnId}/tools`, {
      claimToken: lease.claimToken,
      id,
      name,
      arguments: args,
    }),
  );
}
