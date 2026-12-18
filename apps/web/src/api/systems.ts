/** systems 同源请求与响应契约。 */
import { request, write } from './http';
import { type CatalogSystem, type Grant, parsePlatform } from '@c2k/contracts';

/** @returns 当前可见系统，不返回隐藏系统数量。 @throws {Error} 响应不是合法数组时拒绝。 */
export async function listSystems(): Promise<CatalogSystem[]> {
  const result = await request('/api/v1/systems');
  if (!Array.isArray(result)) throw new Error('目录响应不合法');
  return result.map((item) => parsePlatform('CatalogSystem', item));
}
/** @param name 系统名称，不为空。 @param description 描述，可为空字符串。 @returns 新目录，不为空。 @throws {ApiFailure} 非管理员、冲突或参数失败时拒绝。 */
export async function createSystem(name: string, description: string): Promise<CatalogSystem> {
  return parsePlatform(
    'CatalogSystem',
    await write('/api/v1/systems', 'POST', { name, description }),
  );
}
/** @param id 当前系统UUID @param name 新系统名称 @param description 系统说明，可为空 @returns 更新后的系统，知识库名称同步 @throws {ApiFailure} 无权限、名称冲突或目标不存在时拒绝 */
export async function updateSystem(
  id: string,
  name: string,
  description: string,
): Promise<CatalogSystem> {
  return parsePlatform(
    'CatalogSystem',
    await write(`/api/v1/systems/${encodeURIComponent(id)}`, 'PUT', { name, description }),
  );
}
/** @param id 系统UUID，不为空。 @returns 当前授权目录，不为空。 @throws {ApiFailure} 越权或不存在均404。 */
export async function getSystem(id: string): Promise<CatalogSystem> {
  return parsePlatform('CatalogSystem', await request(`/api/v1/systems/${encodeURIComponent(id)}`));
}
/** @param id 同企业系统UUID，不为空。 @returns 系统资源授权，不为空。 @throws {Error} 权限或契约失败时拒绝。 */
export async function listGrants(id: string): Promise<Grant[]> {
  const result = await request(`/api/v1/systems/${encodeURIComponent(id)}/grants`);
  if (!Array.isArray(result)) throw new Error('授权响应不合法');
  return result.map((item) => parsePlatform('Grant', item));
}
/** @param id 系统UUID，不为空。 @param memberId 同企业启用账号UUID，不为空。 @param granted true授予、false撤销。 @returns 写入完成，无数据。 @throws {ApiFailure} 权限、CSRF或目标失败时拒绝。 */
export async function setGrant(id: string, memberId: string, granted: boolean): Promise<void> {
  const base = `/api/v1/systems/${encodeURIComponent(id)}/grants`;
  await write(
    granted ? base : `${base}/${encodeURIComponent(memberId)}`,
    granted ? 'POST' : 'DELETE',
    granted ? { memberId } : undefined,
  );
}

/** 来源配置输入；无凭证、文件正文或模型参数，分支和系统绑定由用户明确选择。 */
export interface SourceInput {
  /** 企业内展示名称，不能为空。 */
  name: string;
  /** 仓库或运行时资料定位，创建后不可改变类型。 */
  kind: 'REPOSITORY' | 'DOCUMENT';
  /** 不含凭证的Git定位，或运行时资料根下的相对路径。 */
  locator: string;
  /** 仓库明确分支；资料必须传空字符串。 */
  branch: string;
  /** 是否允许新的分析资格检查。 */
  enabled: boolean;
  /** 至少一个同企业系统UUID，不产生继承授权。 */
  systemIds: string[];
  /** 编辑所依据配置版本，创建可省略。 */
  revision?: number;
}
/** @param page 从1开始页码 @param keyword 名称检索，允许空串 @param systemId 可选可读系统UUID，省略不筛选且不继承来源权 @returns 逐项权限过滤后的分页，不含隐藏来源数 @throws {ApiFailure} 身份、权限或参数失败时拒绝 */
export async function listSources(page: number, keyword: string, systemId = '') {
  return parsePlatform(
    'SourcePage',
    await request(
      `/api/v1/sources?page=${page}&keyword=${encodeURIComponent(keyword)}&systemId=${encodeURIComponent(systemId)}`,
    ),
  );
}
/** @param id 来源UUID @returns 当前可见元数据 @throws {ApiFailure} 隐藏或不存在404 */
export async function getSource(id: string) {
  return parsePlatform('Source', await request(`/api/v1/sources/${encodeURIComponent(id)}`));
}
/** @param input 明确来源配置 @param id 编辑ID，创建省略 @returns 保存后的配置版本 @throws {ApiFailure} 版本冲突409，不自动覆盖 */
export async function saveSource(input: SourceInput, id?: string) {
  return parsePlatform(
    'Source',
    await write(
      id ? `/api/v1/sources/${encodeURIComponent(id)}` : '/api/v1/sources',
      id ? 'PUT' : 'POST',
      input,
    ),
  );
}
/** @param id 来源UUID，省略返回管理选择项 @returns 同企业系统摘要，不授予系统内容权限 @throws {Error} 权限或契约不符时拒绝 */
export async function sourceSystems(id?: string) {
  const values = await request(
    id ? `/api/v1/sources/${encodeURIComponent(id)}/bindings` : '/api/v1/sources/system-options',
  );
  if (!Array.isArray(values)) throw new Error('系统摘要不合法');
  return values.map((value) => parsePlatform('CatalogSystem', value));
}
/** @param id 来源UUID @returns 成员范围授权及配置是否过期 @throws {Error} 无管理资格或契约不符时拒绝 */
export async function sourceGrants(id: string) {
  const values = await request(`/api/v1/sources/${encodeURIComponent(id)}/grants`);
  if (!Array.isArray(values)) throw new Error('来源授权不合法');
  return values.map((value) => parsePlatform('SourceGrant', value));
}
/** @param id 来源UUID @param memberId 同企业成员UUID @param revision 当前配置版本 @param allow 授予或撤销 @returns 幂等操作完成 @throws {ApiFailure} 权限、版本或停用失败时拒绝 */
export async function setSourceGrant(
  id: string,
  memberId: string,
  revision: number,
  allow: boolean,
): Promise<void> {
  await write(`/api/v1/sources/${encodeURIComponent(id)}/grants/${allow}`, 'PUT', {
    memberId,
    revision,
  });
}
/** @param id 来源UUID @param revision 当前配置版本 @returns 当前分析资格；不是执行票据，不拉代码或读资料 @throws {ApiFailure} 动作与范围不满足时拒绝 */
export async function checkSource(id: string, revision: number) {
  return parsePlatform(
    'SourceCheck',
    await write(`/api/v1/sources/${encodeURIComponent(id)}/analysis-check`, 'POST', { revision }),
  );
}
/** @param id 当前企业来源 @param revision 最新配置版本 @param enabled 明确启停 @returns 新配置，实际变化使旧来源授权失效 @throws {ApiFailure} 无启停动作403或配置冲突409 */
export async function setSourceStatus(id: string, revision: number, enabled: boolean) {
  return parsePlatform(
    'Source',
    await write(`/api/v1/sources/${encodeURIComponent(id)}/status`, 'PUT', { revision, enabled }),
  );
}
/** @param items 最多500条无凭证来源元数据 @returns 新建/复用数量和稳定UUID @throws {ApiFailure} 任一配置冲突则整批回滚 */
export async function importSourceMetadata(items: SourceInput[]) {
  return parsePlatform('SourceImport', await write('/api/v1/sources/import', 'POST', items));
}

/** @param id 已授权目标UUID，不可为空 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteSystem(id: string): Promise<void> {
  await write(`/api/v1/systems/${encodeURIComponent(id)}`, 'DELETE');
}
/** @param id 已授权目标UUID，不可为空 @param revision 用户确认的非负修订次数 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteSource(id: string, revision: number): Promise<void> {
  await write(`/api/v1/sources/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE');
}
