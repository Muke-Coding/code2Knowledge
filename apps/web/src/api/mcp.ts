/** mcp 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { parsePlatform } from '@c2k/contracts';

/** @param page 起始1页码 @returns 20条MCP接入元数据，不含凭证 @throws {ApiFailure} 无管理动作或响应不合法 */
export async function listMcp(page: number) {
  const rows = await request(`/api/v1/mcp-endpoints?page=${page}`);
  if (!Array.isArray(rows) || rows.length > 20) throw new ApiFailure(0, 'MCP接入响应无效');
  return rows.map((row) => parsePlatform('McpEndpoint', row));
}
/** @param name 接入名称 @param collectionIds 明确集合UUID @param tools 工具白名单 @returns 一次性凭证，调用者只保存在内存 @throws {ApiFailure} 参数或当前管理动作不满足 */
export async function createMcp(name: string, collectionIds: string[], tools: string[]) {
  return parsePlatform(
    'McpCredential',
    await write('/api/v1/mcp-endpoints', 'POST', { name, collectionIds, tools }),
  );
}
/** @param id 接入UUID @param revision 当前控制版本 @returns 一次性新凭证，旧凭证立即失效 @throws {ApiFailure} 权限、版本或撤销冲突 */
export async function rotateMcp(id: string, revision: number) {
  return parsePlatform(
    'McpCredential',
    await write(
      `/api/v1/mcp-endpoints/${encodeURIComponent(id)}/rotate?revision=${revision}`,
      'POST',
      {},
    ),
  );
}
/** @param id 接入UUID @param revision 当前版本 @returns 撤销完成，不能恢复 @throws {ApiFailure} 当前权限或版本不满足 */
export async function revokeMcp(id: string, revision: number): Promise<void> {
  await write(`/api/v1/mcp-endpoints/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE');
}
/** @param id 接入UUID，不为空 @param revision 当前控制版本 @returns 删除完成，凭证失效且列表移除 @throws {ApiFailure} 无删除权限、对象不存在或版本冲突 */
export async function deleteMcp(id: string, revision: number): Promise<void> {
  await write(
    `/api/v1/mcp-endpoints/${encodeURIComponent(id)}/removal?revision=${revision}`,
    'DELETE',
  );
}
