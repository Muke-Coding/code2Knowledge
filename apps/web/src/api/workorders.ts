/** workorders 同源请求与响应契约。 */
import { request, write } from './http';
import { parsePlatform } from '@c2k/contracts';

/** @param page 起始1页码 @param keyword 可选工单名称 @param systemId 系统范围，空串不限 @param state 工单阶段，空串不限 @param creator 创建人姓名或登录名，空串不限 @returns 本人持久化工单分页 @throws {ApiFailure} 无读取动作或响应契约不符 */
export async function listWorkorders(
  page: number,
  keyword = '',
  systemId = '',
  state = '',
  creator = '',
) {
  const query = new URLSearchParams({ page: String(page), keyword });
  if (systemId) query.set('systemId', systemId);
  if (state) query.set('state', state);
  if (creator) query.set('creator', creator);
  return parsePlatform('WorkorderPage', await request(`/api/v1/workorders?${query.toString()}`));
}
/** @param id 本人工单UUID @returns 草稿和执行关联，不包含候选正文 @throws {ApiFailure} 对象不可见404 */
export async function getWorkorder(id: string) {
  return parsePlatform('Workorder', await request(`/api/v1/workorders/${encodeURIComponent(id)}`));
}
/** @param id 客户端稳定UUID @param revision 已读取控制版本 @param definition 类型化可未完成业务草稿 @returns 保存后快照 @throws {ApiFailure} 无动作403、版本冲突409，失败保留本地输入 */
export async function saveWorkorder(
  id: string,
  revision: number,
  definition: import('@c2k/contracts').WorkorderDefinition,
) {
  return parsePlatform(
    'Workorder',
    await write(`/api/v1/workorders/${encodeURIComponent(id)}`, 'PUT', { revision, definition }),
  );
}
/** @param id 本人工单UUID @param revision 当前编辑版本 @param definition 直接派发的完整配置，失败回滚 @returns 已关联任务，网络重试幂等 @throws {ApiFailure} 未完成400、来源不可用404、版本冲突409 */
export async function executeWorkorder(
  id: string,
  revision: number,
  definition: import('@c2k/contracts').WorkorderDefinition,
) {
  return parsePlatform(
    'AnalysisTask',
    await write(`/api/v1/workorders/${encodeURIComponent(id)}/execute`, 'POST', {
      revision,
      definition,
    }),
  );
}
/** @param id 已授权目标UUID，不可为空 @param revision 用户确认的非负修订次数 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteWorkorder(id: string, revision: number): Promise<void> {
  await write(`/api/v1/workorders/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE');
}
