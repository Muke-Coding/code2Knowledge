/** knowledge 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { type CatalogSystem, type KnowledgeEntry, parsePlatform } from '@c2k/contracts';

/**
 * 下载与在线预览相同的已发布知识投影，不包含源码和候选原包。
 * @param id 当前知识集合UUID，不为空。
 * @param release 当前完整发布版本，不为空；变化后须刷新。
 * @param signal 页面生命周期信号，离开时中止并丢弃未完成下载。
 * @returns 浏览器开始下载ZIP，包UUID下保留原目录结构。
 * @throws {ApiFailure} 授权失效、版本变化、网络或响应类型错误时拒绝下载。
 */
export async function downloadKnowledge(
  id: string,
  release: string,
  signal: AbortSignal,
): Promise<void> {
  try {
    const response = await fetch(
      `/api/v1/knowledge/${encodeURIComponent(id)}/export?release=${encodeURIComponent(release)}`,
      { credentials: 'same-origin', redirect: 'error', signal },
    );
    if (!response.ok) {
      if (response.status === 423) window.dispatchEvent(new Event('c2k-session-locked'));
      if (response.status === 403) window.dispatchEvent(new Event('c2k-permissions-changed'));
      if (response.status === 401) window.dispatchEvent(new Event('c2k-session-expired'));
      throw new ApiFailure(
        response.status,
        response.status === 409
          ? '发布版本已变化，请刷新后重新导出'
          : response.status === 404
            ? '知识库不存在或已失去阅读授权'
            : '知识导出失败，请稍后重试',
      );
    }
    if (response.headers.get('content-type')?.split(';')[0] !== 'application/zip')
      throw new Error('导出响应类型无效');
    const archive = await response.blob();
    signal.throwIfAborted();
    const url = URL.createObjectURL(archive);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `knowledge-${id}-${release}.zip`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (reason) {
    if (reason instanceof ApiFailure) throw reason;
    throw new ApiFailure(0, '知识导出未完成，请重试');
  }
}
/** @param reviewId 当前审核 @param systemId 历史成果显式选择，可省略为只读查询 @returns 成果固定归属的系统知识库 @throws {ApiFailure} 未归属409或无权限404 */
export async function publicationTarget(reviewId: string, systemId?: string) {
  const path = `/api/v1/knowledge/review/${encodeURIComponent(reviewId)}/target`;
  return parsePlatform(
    'KnowledgeCollection',
    systemId ? await write(path, 'PUT', { systemId }) : await request(path),
  );
}
/** @param systemId 明确系统UUID @returns 对应知识元数据 @throws {ApiFailure} 无动作或范围时拒绝 */
export async function systemKnowledge(systemId: string) {
  return parsePlatform(
    'KnowledgeCollection',
    await request(`/api/v1/knowledge/system/${encodeURIComponent(systemId)}`),
  );
}
/** @param id 历史知识库UUID @param systemId 明确系统 @param revision 旧库版本 @returns 关联后知识库 @throws {ApiFailure} 已有内容或版本冲突时拒绝 */
export async function bindKnowledgeSystem(id: string, systemId: string, revision: number) {
  return parsePlatform(
    'KnowledgeCollection',
    await write(`/api/v1/knowledge/${encodeURIComponent(id)}/system`, 'PUT', {
      systemId,
      revision,
    }),
  );
}

/** @returns 知识授权可见系统，目录描述始终为空。 @throws {ApiFailure} 无阅读权限或契约错误 */
export async function listKnowledgeSystems(): Promise<CatalogSystem[]> {
  const value = await request('/api/v1/knowledge/systems');
  if (!Array.isArray(value)) throw new ApiFailure(0, '系统列表响应不正确');
  return value.map((item) => parsePlatform('CatalogSystem', { ...item, description: '' }));
}

/** @param page 起始1页码 @param systemId 所属系统 @param keyword 可选集合名称 @returns 独立授权集合分页 @throws {ApiFailure} 无知识动作403 */
export async function listKnowledge(page: number, keyword = '', systemId = '') {
  return parsePlatform(
    'KnowledgePage',
    await request(
      `/api/v1/knowledge?page=${page}&keyword=${encodeURIComponent(keyword)}${systemId ? `&systemId=${encodeURIComponent(systemId)}` : ''}`,
    ),
  );
}
/** @param id 集合UUID @returns 最近100条发布元数据 @throws {ApiFailure} 不可见404、响应异常 */
export async function knowledgeReleases(id: string) {
  const rows = await request(`/api/v1/knowledge/${encodeURIComponent(id)}/releases`);
  if (!Array.isArray(rows) || rows.length > 100) throw new ApiFailure(0, '发布记录响应无效');
  return rows.map((row) => parsePlatform('KnowledgeRelease', row));
}
/** @param id 集合UUID @param page 起始1页码 @param keyword 中文字面检索 @param kind 精确类别，空串不限 @param mode keyword、semantic或hybrid @param packageId 可选包UUID，空串不限 @returns 20条已激活业务结果，无证据 @throws {ApiFailure} 集合无权404、未发布409 */
export async function searchKnowledge(
  id: string,
  page: number,
  keyword = '',
  kind = '',
  mode = 'hybrid',
  packageId = '',
) {
  const rows = await request(
    `/api/v1/knowledge/${encodeURIComponent(id)}/search?page=${page}&keyword=${encodeURIComponent(keyword)}&kind=${encodeURIComponent(kind)}&mode=${encodeURIComponent(mode)}&packageId=${encodeURIComponent(packageId)}`,
  );
  if (!Array.isArray(rows) || rows.length > 20) throw new ApiFailure(0, '知识检索响应无效');
  return rows.map((row) => parsePlatform('KnowledgeEntry', row));
}
/** @param upgradeReleaseId 显式升级当前快照旧包的原发布UUID；省略为普通发布 @param id 集合UUID @param reviewId 确认审核UUID @param revision 当前集合版本 @param packageId 更新的包UUID，空值按工单复用或新建 @param packageName 新包名称，空值取候选名 @returns 后台构建记录，成功排队不等于发布完成 @throws {ApiFailure} 审核/版本409或候选无权404 */
export async function publishKnowledge(
  id: string,
  reviewId: string,
  revision: number,
  packageId = '',
  packageName = '',
  upgradeReleaseId?: string,
) {
  return parsePlatform(
    'KnowledgeRelease',
    await write(`/api/v1/knowledge/${encodeURIComponent(id)}/releases`, 'POST', {
      reviewId,
      revision,
      packageId,
      packageName,
      upgradeReleaseId,
    }),
  );
}
/** @param id 集合UUID @param releaseId READY目标，空串停止 @param revision 当前版本 @returns 原子切换后的集合 @throws {ApiFailure} 目标无效404、并发409 */
export async function activateKnowledge(id: string, releaseId: string, revision: number) {
  return parsePlatform(
    'KnowledgeCollection',
    await write(`/api/v1/knowledge/${encodeURIComponent(id)}/active`, 'PUT', {
      releaseId,
      revision,
    }),
  );
}

/** @param id 集合UUID @returns 当前可见集合元数据 @throws {ApiFailure} 不可见404 */
export async function getKnowledge(id: string) {
  return parsePlatform(
    'KnowledgeCollection',
    await request(`/api/v1/knowledge/${encodeURIComponent(id)}`),
  );
}
/** @param kind 授权主体类别 @param keyword 名称检索 @param page 起始1页码 @returns 20条同企业主体 @throws {ApiFailure} 无知识授权动作403 */
export async function knowledgeSubjects(kind: string, keyword: string, page: number) {
  const rows = await request(
    `/api/v1/knowledge/subjects?kind=${encodeURIComponent(kind)}&keyword=${encodeURIComponent(keyword)}&page=${page}`,
  );
  if (!Array.isArray(rows) || rows.length > 20) throw new ApiFailure(0, '授权主体响应无效');
  return rows.map((row) => parsePlatform('KnowledgeSubject', row));
}
/** @param id 集合UUID @param page 起始1页码 @returns 20条独立授权记录 @throws {ApiFailure} 无管理动作403 */
export async function knowledgeGrants(id: string, page: number) {
  const rows = await request(`/api/v1/knowledge/${encodeURIComponent(id)}/grants?page=${page}`);
  if (!Array.isArray(rows) || rows.length > 20) throw new ApiFailure(0, '授权记录响应无效');
  return rows.map((row) => parsePlatform('KnowledgeGrant', row));
}
/** @param id 集合UUID @param subjectKind 同企业主体类别 @param subjectId 主体UUID @param capability KNOWLEDGE或EVIDENCE @param includeChildren 保留字段，固定为false @param allow 授予或撤销 @param revision 当前集合版本 @returns 管理写入完成 @throws {ApiFailure} 参数400、对象404、版本409 */
export async function grantKnowledge(
  id: string,
  subjectKind: string,
  subjectId: string,
  capability: string,
  includeChildren: boolean,
  allow: boolean,
  revision: number,
): Promise<void> {
  await write(`/api/v1/knowledge/${encodeURIComponent(id)}/grants`, 'PUT', {
    subjectKind,
    subjectId,
    capability,
    includeChildren,
    allow,
    revision,
  });
}

/** 检索能力公开摘要；配置存在不代表模型质量通过。 */
export interface RetrievalStatus {
  /** 管理员已显式配置且向量存储可用。 */
  semanticConfigured: boolean;
  /** 不含端点和凭证的状态说明。 */
  message: string;
}
/** @returns 部署专用检索开关及安全提示，不包含模型地址或凭证 @throws {ApiFailure} 身份或响应格式错误 */
export async function retrievalStatus(): Promise<RetrievalStatus> {
  const value = await request('/api/v1/knowledge/retrieval');
  if (
    !value ||
    typeof value !== 'object' ||
    !('semanticConfigured' in value) ||
    typeof value.semanticConfigured !== 'boolean' ||
    !('message' in value) ||
    typeof value.message !== 'string'
  )
    throw new ApiFailure(0, '检索状态响应无效');
  return { semanticConfigured: value.semanticConfigured, message: value.message };
}
/** @param id 当前集合UUID @param key 精确条目键 @returns 与列表分页无关的当前授权条目；无证据 @throws {ApiFailure} 当前授权、发布或响应失效 */
export async function getKnowledgeEntry(id: string, key: string): Promise<KnowledgeEntry> {
  return parsePlatform(
    'KnowledgeEntry',
    await request(
      `/api/v1/knowledge/${encodeURIComponent(id)}/item?key=${encodeURIComponent(key)}`,
    ),
  );
}

/** @param id 当前集合UUID @param key 版本内精确条目键 @param release 结果固定版本UUID @returns 独立授权的片段JSON，不返回完整代码；版本切换409 @throws {ApiFailure} 动作403、对象404或版本409 */
export async function readKnowledgeEvidence(
  id: string,
  key: string,
  release: string,
): Promise<string> {
  const value = await request(
    `/api/v1/knowledge/${encodeURIComponent(id)}/evidence?key=${encodeURIComponent(key)}&release=${encodeURIComponent(release)}`,
  );
  return JSON.stringify(value, null, 2);
}
/** @param id 已授权目标UUID，不可为空 @param revision 用户确认的非负修订次数 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteKnowledge(id: string, revision: number): Promise<void> {
  await write(`/api/v1/knowledge/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE');
}

/** 浏览器导入的包内来源映射；版本和资源授权由服务端重新核验。 */
export interface KnowledgeImportBinding {
  /** 平台来源UUID。 */
  sourceId: string;
  /** 当前平台来源版本。 */
  revision: number;
  /** 包内代码仓库名或资料标识。 */
  repository: string;
  /** 代码commit或资料SHA256。 */
  commit: string;
  /** 来源类别。 */
  kind: 'code' | 'document';
  /** 资料相对路径；代码为空。 */
  path: string;
}
/** @param archive Skill导出ZIP @returns 固定契约校验报告，不代表代码真实性 @throws {ApiFailure} 身份、动作或契约失败 */
export async function inspectKnowledgeImport(archive: File) {
  const form = new FormData();
  form.set('archive', archive);
  return parsePlatform(
    'CandidateReport',
    await write('/api/v1/candidates/import/inspect', 'POST', form),
  );
}
/** @param archive 已确认的Skill ZIP @param bindings 全部来源映射 @param requestId 重试沿用UUID @param systemId 明确目标系统 @returns 私有候选回执，不自动审核发布 @throws {ApiFailure} 失权、版本变更、幂等冲突或校验失败 */
export async function importKnowledge(
  archive: File,
  bindings: KnowledgeImportBinding[],
  requestId: string,
  systemId: string,
) {
  const form = new FormData();
  form.set('systemId', systemId);
  form.set('archive', archive);
  form.set(
    'bindings',
    new Blob([JSON.stringify(bindings)], { type: 'application/json;charset=utf-8' }),
    'bindings.json',
  );
  form.set('requestId', requestId);
  return parsePlatform('Candidate', await write('/api/v1/candidates/import', 'POST', form));
}

/** 知识包公开身份；不包含候选、内部血缘键或源码。 */
export interface KnowledgePackage {
  /** 稳定包UUID。 */
  id: string;
  /** 业务包名称。 */
  name: string;
  /** 当前快照内的原始包版本；未发布为空。 */
  originReleaseId: string;
}
/** 独立向量索引状态，不代表模型质量已验收。 */
export interface KnowledgeIndexStatus {
  /** 最新任务状态；未建为NOT_BUILT。 */
  state: string;
  /** 安全状态说明。 */
  message: string;
  /** 部署是否配置并允许模型调用。 */
  configured: boolean;
  /** 当前快照是否已有同配置完整向量索引。 */
  ready: boolean;
  /** 最新索引已提交的条目数；旧响应未提供时不展示。 */
  processedEntries?: number;
  /** 本次快照的条目总数。 */
  totalEntries?: number;
  /** 已持久化的独立片段数。 */
  fragmentCount?: number;
  /** 最近进度提交的ISO时间，尚未开始为空。 */
  updatedAt?: string;
}
/** @param id 已授权集合UUID @returns 包身份和当前版本 @throws {ApiFailure} 无权限或响应结构异常 */
export async function knowledgePackages(id: string): Promise<KnowledgePackage[]> {
  const value: unknown = await request(`/api/v1/knowledge/${encodeURIComponent(id)}/packages`);
  if (
    !Array.isArray(value) ||
    !value.every(
      (row: unknown) =>
        row &&
        typeof row === 'object' &&
        'id' in row &&
        typeof row.id === 'string' &&
        'name' in row &&
        typeof row.name === 'string' &&
        'originReleaseId' in row &&
        typeof row.originReleaseId === 'string',
    )
  )
    throw new ApiFailure(0, '知识包响应无效');
  return value as KnowledgePackage[];
}
/** @param id 已授权集合UUID @param rebuild 是否经用户确认重建 @returns 安全索引状态 @throws {ApiFailure} 失权、未配置或响应格式异常 */
export async function knowledgeIndex(id: string, rebuild = false): Promise<KnowledgeIndexStatus> {
  const url = `/api/v1/knowledge/${encodeURIComponent(id)}/index`;
  const value: unknown = rebuild ? await write(url, 'POST', {}) : await request(url);
  if (
    !value ||
    typeof value !== 'object' ||
    !('state' in value) ||
    typeof value.state !== 'string' ||
    !('message' in value) ||
    typeof value.message !== 'string' ||
    !('configured' in value) ||
    typeof value.configured !== 'boolean' ||
    !('ready' in value) ||
    typeof value.ready !== 'boolean'
  )
    throw new ApiFailure(0, '向量索引响应无效');
  for (const key of ['processedEntries', 'totalEntries', 'fragmentCount']) {
    const count = (value as Record<string, unknown>)[key];
    if (
      count !== undefined &&
      (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
    )
      throw new ApiFailure(0, '向量索引进度响应无效');
  }
  const updated = (value as Record<string, unknown>).updatedAt;
  if (
    updated !== undefined &&
    (typeof updated !== 'string' || (updated !== '' && !Number.isFinite(Date.parse(updated))))
  )
    throw new ApiFailure(0, '向量索引更新时间无效');
  return value as KnowledgeIndexStatus;
}
/** @param id 已授权集合 @param key 当前快照条目键 @returns 同包显式关联，无证据 @throws {ApiFailure} 无权限或版本不存在 */
export async function relatedKnowledge(id: string, key: string) {
  const rows = await request(
    `/api/v1/knowledge/${encodeURIComponent(id)}/related?key=${encodeURIComponent(key)}`,
  );
  if (!Array.isArray(rows) || rows.length > 20) throw new ApiFailure(0, '关联知识响应无效');
  return rows.map((row) => parsePlatform('KnowledgeEntry', row));
}

/** @param page 起始1页码 @param systemId 所属系统 @param query 企业业务问题 @param kind 可选类别 @returns 当前成员全部可读集合的混合结果 @throws {ApiFailure} 动作失权或响应格式异常 */
export async function searchAllKnowledge(page: number, query: string, kind = '', systemId = '') {
  const rows = await request(
    `/api/v1/knowledge/search?page=${page}&keyword=${encodeURIComponent(query)}&kind=${encodeURIComponent(kind)}${systemId ? `&systemId=${encodeURIComponent(systemId)}` : ''}`,
  );
  if (!Array.isArray(rows) || rows.length > 20) throw new ApiFailure(0, '跨库检索响应无效');
  return rows.map((row) => parsePlatform('KnowledgeEntry', row));
}

/** @param id 已授权集合UUID @returns 当前发布知识文件目录；无候选或原包路径 @throws {ApiFailure} 无权或未发布时拒绝 */
export async function knowledgeFiles(id: string) {
  const rows = await request(`/api/v1/knowledge/${encodeURIComponent(id)}/files`);
  if (!Array.isArray(rows)) throw new ApiFailure(0, '知识目录响应无效');
  return rows.map((row) => parsePlatform('KnowledgeFile', row));
}
/** @param id 已授权集合UUID @param pack 发布内稳定包UUID @param path 包内路径 @param release 固定目录版本 @returns 剥离证据文件正文 @throws {ApiFailure} 无权、版本变化或对象损坏时拒绝 */
export async function knowledgeFile(id: string, pack: string, path: string, release: string) {
  return parsePlatform(
    'KnowledgeFileContent',
    await request(
      `/api/v1/knowledge/${encodeURIComponent(id)}/file?${new URLSearchParams({ packageId: pack, path, release })}`,
    ),
  );
}
