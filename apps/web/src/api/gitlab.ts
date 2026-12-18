/** gitlab 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { type KnowledgeImportBinding } from './knowledge';
import { parsePlatform } from '@c2k/contracts';

/** @param collection 集合UUID @param importing 是否读取导入用配置 @returns 本企业非秘密配置 @throws {ApiFailure} 无权限或集合不存在 */
export async function getGitLabSettings(collection: string, importing = false) {
  return parsePlatform(
    'GitLabSettings',
    await request(
      `/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab${importing ? '/import-settings' : ''}`,
    ),
  );
}
/** @param collection 集合UUID @param input 无凭证关联及版本 @returns 保存后的配置 @throws {ApiFailure} 字段、权限或并发失败 */
export async function saveGitLabSettings(
  collection: string,
  input: Omit<import('@c2k/contracts').GitLabSettings, 'profiles'>,
) {
  return parsePlatform(
    'GitLabSettings',
    await write(`/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab`, 'PUT', input),
  );
}
/** @param collection 集合UUID @param revision 当前关联版本 @returns 停用完成，保留历史 @throws {ApiFailure} 失权或配置变化 */
export async function removeGitLabSettings(collection: string, revision: number): Promise<void> {
  await write(
    `/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab?revision=${revision}`,
    'DELETE',
  );
}
/** @param collection 集合UUID @param selection 扫描目录与固定提交版本；省略使用原配置 @returns 当前分支固定commit及校验清单 @throws {ApiFailure} 配置、远端或契约失败 */
export async function inspectGitLab(
  collection: string,
  selection?: {
    /** 本次选择的知识根，须位于集合关联目录内。 */
    directory: string;
    /** 首次扫描固定的完整提交。 */
    commit: string;
    /** 扫描时集合关联版本。 */
    revision: number;
  },
) {
  return parsePlatform(
    'GitLabInspection',
    await write(
      `/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab/inspect`,
      'POST',
      selection,
    ),
  );
}
/** @param collection 集合UUID @param commit 预览完整提交 @param revision 预览关联版本 @param bindings 全部来源映射 @param directory 选中的知识根，省略沿用配置 @returns 私有候选 @throws {ApiFailure} 失权、版本或契约失败 */
export async function importGitLab(
  collection: string,
  commit: string,
  revision: number,
  bindings: KnowledgeImportBinding[],
  directory?: string,
) {
  return parsePlatform(
    'Candidate',
    await write(`/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab/imports`, 'POST', {
      commit,
      revision,
      bindings,
      directory,
    }),
  );
}
/** @param collection 集合UUID @param releaseId 当前发布版本 @param packageId 已发布包 @param revision 当前关联版本 @returns 已确认独立分支与提交 @throws {ApiFailure} 失权、冲突或远端失败 */
export async function exportGitLab(
  collection: string,
  releaseId: string,
  packageId: string,
  revision: number,
) {
  return parsePlatform(
    'GitLabDelivery',
    await write(`/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab/exports`, 'POST', {
      releaseId,
      packageId,
      revision,
    }),
  );
}
/** @param collection 集合UUID @returns 最新20条成功回执，无正文 @throws {ApiFailure} 无配置管理权限 */
export async function gitLabHistory(collection: string) {
  const value = await request(`/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab/history`);
  if (!Array.isArray(value)) throw new ApiFailure(0, 'GitLab回执响应不完整');
  return value.map((item) => parsePlatform('GitLabTransfer', item));
}

/**
 * @param collection 已授权知识集合UUID
 * @param cursor 固定提交、关联版本和从1开始的页码，首次扫描省略；后续必须沿用完整游标
 * @returns 本页知识根、固定commit和下一页；directories为空表示本页未发现符合结构的目录
 * @throws {ApiFailure} 失权、配置变化、GitLab分页响应不合约或连接失败
 */
export async function scanGitLab(
  collection: string,
  cursor?: {
    /** 首次扫描固定的完整提交。 */
    commit: string;
    /** 首次扫描固定的关联版本。 */
    revision: number;
    /** 从1开始的远端目录页码。 */
    page: number;
  },
) {
  return parsePlatform(
    'GitLabScan',
    await write(`/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab/scan`, 'POST', cursor),
  );
}
/**
 * @param collection 已配置知识集合UUID
 * @returns 当前分支只读连接结果，不测试回写权限，也不返回实例地址或凭证
 * @throws {ApiFailure} 缺少配置管理动作、配置变化、证书、凭证或网络失败
 */
export async function checkGitLab(collection: string) {
  return parsePlatform(
    'GitLabConnection',
    await write(`/api/v1/knowledge/${encodeURIComponent(collection)}/gitlab/check`, 'POST'),
  );
}
