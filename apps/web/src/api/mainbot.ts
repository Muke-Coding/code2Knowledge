/** mainbot 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { type CatalogSystem, parsePlatform } from '@c2k/contracts';

/** @returns 当前可分析或阅读已发布知识的系统；不要求目录管理读取动作。 @throws {ApiFailure} 身份、Mainbot权限或响应契约失败。 */
export async function listMainbotSystems(): Promise<CatalogSystem[]> {
  const value = await request('/api/v1/mainbot/systems');
  if (!Array.isArray(value)) throw new ApiFailure(0, '系统列表响应不正确');
  return value.map((item) => parsePlatform('CatalogSystem', item));
}
/** @returns 当前本人会话摘要；逐项校验响应，不恢复其他用户的会话。 @throws {ApiFailure} 身份、权限、网络或响应契约失败。 */
export async function listMainbotSessions() {
  const value = await request('/api/v1/mainbot/sessions');
  if (!Array.isArray(value)) throw new ApiFailure(0, '会话列表响应不正确');
  return value.map((item) => parsePlatform('MainbotSession', item));
}
/** @param id 本人会话UUID @returns 当前权限下的消息与确认单 @throws {ApiFailure} 无权限、对象不存在或响应异常。 */
export async function getMainbotSession(id: string) {
  return parsePlatform(
    'MainbotSession',
    await request(`/api/v1/mainbot/sessions/${encodeURIComponent(id)}`),
  );
}
/** @param input 固定的可选系统、本人设备及CLI，不包含模型配置 @returns 持久化会话 @throws {ApiFailure} 资源授权、字段或设备状态不符合要求。 */
export async function createMainbotSession(input: {
  /** 幂等会话UUID。 */ id: string;
  /** 可见会话名称。 */ title: string;
  /** 已授权系统；空字符串表示普通对话。 */ systemId: string;
  /** 本人设备。 */ deviceId: string;
  /** Claude或Codex。 */ agentId: string;
}) {
  return parsePlatform('MainbotSession', await write('/api/v1/mainbot/sessions', 'POST', input));
}
/** @param sessionId 本人会话UUID @param id 消息幂等UUID，网络失败后复用 @param content 用户本次明确输入 @param files 用户显式选择的附件；重试复用原文件与消息ID @returns 排队后的持久化会话 @throws {ApiFailure} 在途冲突、权限或网络失败。 */
export async function sendMainbotMessage(
  sessionId: string,
  id: string,
  content: string,
  files: File[] = [],
) {
  if (files.length) {
    const data = new FormData();
    data.append('message', id);
    data.append('content', content);
    for (const file of files) data.append('files', file);
    return parsePlatform(
      'MainbotSession',
      await write(
        `/api/v1/mainbot/sessions/${encodeURIComponent(sessionId)}/messages`,
        'POST',
        data,
      ),
    );
  }
  return parsePlatform(
    'MainbotSession',
    await write(`/api/v1/mainbot/sessions/${encodeURIComponent(sessionId)}/messages`, 'POST', {
      id,
      content,
    }),
  );
}
/** @param id 本人会话UUID @returns 取消后的真实会话；不撤回已确认的业务写入 @throws {ApiFailure} 身份或网络失败。 */
export async function cancelMainbotTurn(id: string) {
  return parsePlatform(
    'MainbotSession',
    await write(`/api/v1/mainbot/sessions/${encodeURIComponent(id)}/cancel`, 'POST'),
  );
}
/** @param sessionId 本人会话UUID @param actionId 绑定精确参数的确认单UUID @param decision 明确确认或拒绝 @returns 实际结果会话；重复确认由服务端幂等 @throws {ApiFailure} 撤权、状态冲突或业务失败。 */
export async function decideMainbotAction(
  sessionId: string,
  actionId: string,
  decision: 'confirm' | 'reject',
) {
  return parsePlatform(
    'MainbotSession',
    await write(
      `/api/v1/mainbot/sessions/${encodeURIComponent(sessionId)}/actions/${encodeURIComponent(actionId)}/${decision}`,
      'POST',
    ),
  );
}

/** @param id 本人历史会话标识 @returns 删除后无正文 @throws {ApiFailure} 无权、执行中或网络失败 */
export async function deleteMainbotSession(id: string): Promise<void> {
  await write(`/api/v1/mainbot/sessions/${encodeURIComponent(id)}`, 'DELETE');
}
