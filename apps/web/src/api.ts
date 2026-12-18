/** 同源浏览器API入口；会话凭据不落localStorage，每次写入取得会话CSRF，响应执行源契约校验。 */
import { parsePlatform } from '@c2k/contracts';
import type {
  Session,
  Member,
  CatalogSystem,
  Grant,
  DirectorySelection,
  KnowledgeEntry,
} from '@c2k/contracts';

/** 本地登录凭证，仅在本次请求与表单内存在，不持久化。 */
export interface LoginValues {
  /** 部署内登录名，不为空。 */
  username: string;
  /** 本次密码，不为空，不记录。 */
  password: string;
}
/** 成员创建输入；必选角色，企业取自服务端会话。 */
export interface NewMemberValues {
  /** 本地登录名或工号。 */ username: string;
  /** 仅本地成员提交。 */ password?: string;
  /** 企业成员工号。 */ ldapUid?: string;
  /** 至少一个本企业角色UUID，不能重复。 */
  roleIds: string[];
  /** 显示名称，1到80字符，不为空。 */
  displayName: string;
}

/** 受控HTTP失败；仅展示通过错误契约校验的提示，不显示网络堆栈或未知正文。 */
export class ApiFailure extends Error {
  /** HTTP失败状态，0表示网络或响应契约失败。 */
  readonly status: number;
  /** 通过错误契约校验的业务代码；网络异常为空。 */
  readonly code: string;
  /**
   * 创建浏览器可处理失败。
   * @param status HTTP状态，0表示非HTTP失败。
   * @param message 安全中文提示，不含凭证与未知服务正文。
   * @param code 已校验业务代码，缺省为空。
   * @returns 新异常实例，不为空。
   */
  constructor(status: number, message: string, code = '') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
/**
 * 有界读取JSON，避免错误代理返回无限内容；超时由调用方控制。
 * @param response HTTP响应，不为空。
 * @param maximum 最大响应字节数；默认1MiB，资产JSON因转义允许4MiB。
 * @returns 未校验JSON，可能为null，必须经契约校验再使用。
 * @throws {Error} 正文超过调用方上限、为空或JSON无效时拒绝。
 */
async function body(response: Response, maximum = 1048576): Promise<unknown> {
  if (!response.body) throw new Error('响应正文为空');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let content = '';
  let count = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      count += part.value.byteLength;
      if (count > maximum) throw new Error('响应超限');
      content += decoder.decode(part.value, { stream: true });
    }
    content += decoder.decode();
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return JSON.parse(content);
}
/**
 * 发送同源请求，统一超时与错误处理；无自动重试，避免重复创建。
 * @param path 固定同源API路径，不为空。
 * @param options 请求方法与正文，默认GET，不得包含外部URL。
 * @returns 未校验响应JSON；204返回null。
 * @throws {ApiFailure} 网络、契约或受控HTTP错误时抛出。
 */
async function request(path: string, options: RequestInit = {}): Promise<unknown> {
  const controller = new AbortController();
  // ZIP上传60秒；GitLab多文件读取5分钟并支持相同输入重试，属于HTTP预算，不改变逆向任务执行时限。
  const timeout = window.setTimeout(
    () => controller.abort(),
    path.includes('/gitlab/')
      ? 300000
      : path.startsWith('/api/v1/candidates/import')
        ? 60000
        : path.startsWith('/api/v1/embedding-settings')
          ? 30000
          : 10000,
  );
  try {
    const response = await fetch(path, {
      ...options,
      credentials: 'same-origin',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 423) window.dispatchEvent(new Event('c2k-session-locked'));
      if (response.status === 403) window.dispatchEvent(new Event('c2k-permissions-changed'));
      if (response.status === 401 && path !== '/api/v1/auth/login')
        window.dispatchEvent(new Event('c2k-session-expired'));
      let message = '请求未完成，请稍后重试';
      let code = '';
      try {
        const error = parsePlatform('ApiError', await body(response, 1048576));
        message = error.message;
        code = error.code;
      } catch {
        /* 不展示不可信代理正文。 */
      }
      throw new ApiFailure(response.status, message, code);
    }
    // 日志单页最多200片，每片Base64最多5464字节，连同JSON字段可能超过1MiB。
    // 仅为固定日志接口放宽到2MiB，仍由契约限制片数及单片大小。
    // 4MiB原文字节经过JSON最坏六倍转义；仅固定资产正文接口保留32MiB响应预算。
    const maximum =
      path.startsWith('/api/v1/incremental/diff/') ||
      /^\/api\/v1\/(?:candidates|reviews|knowledge)\/[^/?]+\/(?:content|file)\?/.test(path)
        ? 33554432
        : /^\/api\/v1\/analyses\/[^/?]+\/events\?after=/.test(path)
          ? 2097152
          : 1048576;
    return response.status === 204 ? null : await body(response, maximum);
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    throw new ApiFailure(0, '无法连接平台，请确认服务已启动后重试');
  } finally {
    window.clearTimeout(timeout);
  }
}
/**
 * 使用当前会话CSRF发送写入，登录和退出也不豁免；令牌只在本次调用内存在。
 * @param path 同源API路径，不为空。
 * @param method POST/PATCH/DELETE，不为空。
 * @param payload JSON对象或表单；无正文允许undefined。
 * @returns 未校验JSON，204返回null。
 * @throws {ApiFailure} CSRF失效、权限或业务失败时抛出。
 */
async function write(
  path: string,
  method: string,
  payload?: object | URLSearchParams | FormData,
): Promise<unknown> {
  const csrf = parsePlatform('Csrf', await request('/api/v1/auth/csrf'));
  const form = payload instanceof URLSearchParams;
  const multipart = payload instanceof FormData;
  return request(path, {
    method,
    headers: {
      [csrf.headerName]: csrf.token,
      ...(multipart
        ? {}
        : { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' }),
    },
    body: payload
      ? multipart
        ? payload
        : form
          ? payload.toString()
          : JSON.stringify(payload)
      : null,
  });
}
/** @returns 当前公开会话，不为空。 @throws {ApiFailure} 未登录或禁用时401。 */
export async function getSession(): Promise<Session> {
  return parsePlatform('Session', await request('/api/v1/auth/session'));
}
/**
 * 按指定方式登录，服务端轮换会话；密码不缓存且不记录。
 * @param username 登录名，不为空。
 * @param password 本次密码，不为空。
 * @param method 用户选择的认证方式。
 * @returns 登录后的公开会话，不为空。
 * @throws {ApiFailure} 密码错误、限速或网络失败时拒绝。
 */
export async function login(
  username: string,
  password: string,
  method: 'local' | 'ldap',
): Promise<Session> {
  await write('/api/v1/auth/login', 'POST', new URLSearchParams({ username, password, method }));
  return getSession();
}
/** @returns 退出完成，无返回数据。 @throws {ApiFailure} 会话或网络失败时拒绝。 */
export async function logout(): Promise<void> {
  await write('/api/v1/auth/logout', 'POST');
}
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
/** @returns 同企业公开成员视图，不为空。 @throws {Error} 非管理员或契约失败时拒绝。 */
export async function listMembers(): Promise<Member[]> {
  const result = await request('/api/v1/members');
  if (!Array.isArray(result)) throw new Error('成员响应不合法');
  return result.map((item) => parsePlatform('Member', item));
}
/** @param values 新普通成员资料和密码，不为空。 @returns 新成员公开视图，不含密码。 @throws {ApiFailure} 权限、重名或参数失败时拒绝。 */
export async function createMember(values: NewMemberValues): Promise<Member> {
  return parsePlatform('Member', await write('/api/v1/members', 'POST', values));
}
/** @param id 普通成员UUID，不为空。 @param enabled 目标状态。 @returns 更新完成，无数据。 @throws {ApiFailure} 无管理资格或目标非法时拒绝。 */
export async function setMemberStatus(id: string, enabled: boolean): Promise<void> {
  await write(`/api/v1/members/${encodeURIComponent(id)}/status`, 'PATCH', { enabled });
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
/** @param error 未知失败，允许null。 @returns 安全中文提示，不回显未知异常文本。 */
export function failureMessage(error: unknown): string {
  return error instanceof ApiFailure ? error.message : '响应格式不正确，请刷新后重试';
}
/** @returns 当前所有者私有设备，不含凭证。 @throws {Error} 身份或响应契约错误时拒绝。 */
export async function listDevices() {
  const result = await request('/api/v1/devices');
  if (!Array.isArray(result)) throw new Error('设备响应不合法');
  return result.map((item) => parsePlatform('Device', item));
}
/** @returns 新5分钟单次配对码，仅保留页面内存，禁止日志记录。 @throws {ApiFailure} 会话或CSRF错误时拒绝。 */
export async function createPairing() {
  return parsePlatform('Pairing', await write('/api/v1/devices/pairings', 'POST'));
}
/** @param id 所有者设备UUID，不为空。 @returns 撤销完成，无返回数据。 @throws {ApiFailure} 无权、身份失效或写保护失败时拒绝。 */
export async function revokeDevice(id: string): Promise<void> {
  await write(`/api/v1/devices/${encodeURIComponent(id)}`, 'DELETE');
}
/** @param id 所有者设备UUID，不为空。 @returns 删除登记完成；凭证失效，历史任务与审计保留，无返回数据。 @throws {ApiFailure} 无删除权限、非本人设备或CSRF失败时拒绝。 */
export async function deleteDevice(id: string): Promise<void> {
  await write(`/api/v1/devices/${encodeURIComponent(id)}/registration`, 'DELETE');
}

/** 角色写入请求；权限必须显式提交，空数组代表无附加动作。 */
export interface RoleInput {
  /** 企业内角色名，1至80字符。 */
  name: string;
  /** 职责说明，可为空字符串。 */
  description: string;
  /** 已实现动作码数组，不允许重复或未知值。 */
  permissions: string[];
  /** 编辑时当前版本，创建可不传。 */
  revision?: number;
}
/** @returns 当前企业及只读内置角色。 @throws {Error} 权限不足或响应契约不符时拒绝。 */
export async function listRoles() {
  const values = await request('/api/v1/roles');
  if (!Array.isArray(values)) throw new Error('角色响应不合法');
  return values.map((value) => parsePlatform('Role', value));
}
/** @returns 已实现权限目录。 @throws {Error} 权限不足或契约不符时拒绝。 */
export async function listPermissions() {
  const values = await request('/api/v1/permissions');
  if (!Array.isArray(values)) throw new Error('权限响应不合法');
  return values.map((value) => parsePlatform('Permission', value));
}
/** @param input 完整角色输入，不为空。 @param id 编辑角色ID，undefined创建。 @returns 新角色版本。 @throws {ApiFailure} 无权、重名或冲突时拒绝，不自动覆盖。 */
export async function saveRole(input: RoleInput, id?: string) {
  return parsePlatform(
    'Role',
    await write(
      id ? `/api/v1/roles/${encodeURIComponent(id)}` : '/api/v1/roles',
      id ? 'PUT' : 'POST',
      input,
    ),
  );
}
/** @param id 自定义角色ID。 @param revision 当前版本。 @returns 删除完成。 @throws {ApiFailure} 有成员引用、内置或版本冲突时拒绝。 */
export async function deleteRole(id: string, revision: number): Promise<void> {
  await write(`/api/v1/roles/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE');
}
/** @param id 普通成员ID。 @returns 当前角色ID和并发版本。 @throws {ApiFailure} 无权或目标非法时拒绝。 */
export async function getMemberRoles(id: string) {
  return parsePlatform(
    'MemberRoles',
    await request(`/api/v1/members/${encodeURIComponent(id)}/roles`),
  );
}
/** @param id 普通成员ID。 @param roleIds 显式角色数组，空表示撤销附加角色。 @param revision 已读取版本。 @returns 分配完成。 @throws {ApiFailure} 无权、跨企业或版本冲突时拒绝。 */
export async function setMemberRoles(
  id: string,
  roleIds: string[],
  revision: number,
): Promise<void> {
  await write(`/api/v1/members/${encodeURIComponent(id)}/roles`, 'PUT', { roleIds, revision });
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

/** 来源预检创建输入；幂等键由页面为一次创建生成，网络重试保留相同值。 */
export interface TaskInput {
  /** 任务名称，1至120字符。 */
  name: string;
  /** 当前逐项授权仓库来源UUID。 */
  sourceId: string;
  /** 确认的来源配置版本。 */
  sourceRevision: number;
  /** 本人私有设备UUID。 */
  deviceId: string;
  /** 本次创建幂等UUID。 */
  requestId: string;
}
/** @param page 从1开始的页码 @param keyword 可选搜索词，省略或空串搜索全部当前授权记录；最多120字符 @returns 本人任务分页，无他人数量 @throws {ApiFailure} 身份或契约失败 */
export async function listTasks(page: number, keyword = '') {
  return parsePlatform(
    'TaskPage',
    await request(`/api/v1/tasks?page=${page}&keyword=${encodeURIComponent(keyword)}`),
  );
}
/** @param input 已确认来源/设备和幂等键 @returns 新任务或原同请求任务 @throws {ApiFailure} 无范围、版本或幂等冲突拒绝，不自动新建 */
export async function createTask(input: TaskInput) {
  return parsePlatform('Task', await write('/api/v1/tasks', 'POST', input));
}
/** @param id 本人任务UUID @returns 当前状态 @throws {ApiFailure} 他人或不存在404 */
export async function getTask(id: string) {
  return parsePlatform('Task', await request(`/api/v1/tasks/${encodeURIComponent(id)}`));
}
/** @param id 本人任务UUID @returns 所有尝试，新尝试在前 @throws {Error} 契约或权限失败 */
export async function taskAttempts(id: string) {
  const values = await request(`/api/v1/tasks/${encodeURIComponent(id)}/attempts`);
  if (!Array.isArray(values)) throw new Error('尝试列表不合法');
  return values.map((value) => parsePlatform('Task', value));
}
/** @param id 本人任务UUID @param revision 当前控制版本 @param retry true重试false取消 @returns 最新状态 @throws {ApiFailure} 旧版本或不允许状态409，不能覆盖 */
export async function controlTask(id: string, revision: number, retry: boolean) {
  return parsePlatform(
    'Task',
    await write(`/api/v1/tasks/${encodeURIComponent(id)}/${retry ? 'retry' : 'cancel'}`, 'POST', {
      revision,
    }),
  );
}

/** @param page 从1开始的页码 @param keyword 可选搜索词，省略或空串搜索全部当前授权记录；最多120字符 @param systemId 可选可读系统UUID，省略不筛选且不继承来源权 @returns 当前仍具全部来源资格的本人候选，不含他人数量 @throws {ApiFailure} 身份、权限或网络失败；契约不符拒绝 */
export async function listCandidates(page: number, keyword = '', systemId = '') {
  return parsePlatform(
    'CandidatePage',
    await request(
      `/api/v1/candidates?page=${page}&keyword=${encodeURIComponent(keyword)}&systemId=${encodeURIComponent(systemId)}`,
    ),
  );
}
/** @param id 本人候选UUID @returns 固定内核校验的资产摘要，不含正文 @throws {ApiFailure} 无权或不存在均404，动作资格缺失403 */
export async function getCandidate(id: string) {
  return parsePlatform(
    'CandidateReport',
    await request(`/api/v1/candidates/${encodeURIComponent(id)}`),
  );
}
/**
 * 当前会话重新授权并下载原始ZIP，不将文件作为HTML展示或打开外部URL。
 * @param id 本人候选UUID，不为空。
 * @param signal 页面生命周期中止信号，关闭候选或卸载时必须中止。
 * @returns 浏览器开始下载；对象URL在触发后释放，不持久保存正文。
 * @throws {ApiFailure} 读取超8MiB、超时、失去授权或响应格式错误时拒绝。
 */
export async function downloadCandidate(id: string, signal: AbortSignal): Promise<void> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 20000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(`/api/v1/candidates/${encodeURIComponent(id)}/archive`, {
      credentials: 'same-origin',
      redirect: 'error',
      signal: AbortSignal.any([controller.signal, signal]),
    });
    if (!response.ok) {
      if (response.status === 423) window.dispatchEvent(new Event('c2k-session-locked'));
      if (response.status === 403) window.dispatchEvent(new Event('c2k-permissions-changed'));
      if (response.status === 401) window.dispatchEvent(new Event('c2k-session-expired'));
      throw new ApiFailure(
        response.status,
        response.status === 404 ? '候选不存在或已失去来源授权' : '无法下载候选，请稍后重试',
      );
    }
    if (
      !response.body ||
      response.headers.get('content-type')?.split(';')[0] !== 'application/octet-stream'
    )
      throw new Error('download');
    reader = response.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let length = 0;
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > 8388608) throw new Error('limit');
      parts.push(new Uint8Array(part.value));
    }
    signal.throwIfAborted();
    controller.signal.throwIfAborted();
    const url = URL.createObjectURL(new Blob(parts, { type: 'application/zip' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `candidate-${id}.zip`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (reason) {
    if (reason instanceof ApiFailure) throw reason;
    throw new ApiFailure(0, '下载未完成，请重试');
  } finally {
    window.clearTimeout(timeout);
    await reader?.cancel().catch(() => undefined);
    reader?.releaseLock();
  }
}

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

/** 多来源逆向创建输入；Web不收集模型端点或凭证，资料选择必须显式提交。 */
export interface AnalysisInput {
  /** 本次固定执行CLI；省略仅兼容历史Claude请求，不包含模型设置。 */
  agentId?: string;
  /** 用户任务名称。 */
  name: string;
  /** 产品稳定slug。 */
  product: string;
  /** 业务域稳定slug。 */
  domain: string;
  /** 明确业务范围，1至2000字符。 */
  scope: string;
  /** INCLUDE必须选资料，NONE不得含资料。 */
  documentsChoice: 'INCLUDE' | 'NONE';
  /** 全部代码/资料来源及本次稳定别名，最多16项。 */
  sources: AnalysisSourceInput[];
  /** 本人私有设备UUID。 */
  deviceId: string;
  /** 创建幂等UUID。 */
  requestId: string;
}
/** 单个已授权来源选择；允许本次分支/路径范围，不提交本机目录。 */
export interface AnalysisSourceInput {
  /** 来源UUID。 */
  sourceId: string;
  /** 本次确认配置版本。 */
  revision: number;
  /** 本次唯一材料标识。 */
  alias: string;
  /** 本次分支，省略或空串沿用来源默认。 */
  branch?: string | null;
  /** 仓库内精确路径，省略或空数组全仓库；设备资料目录选择为空数组。 */
  paths?: string[] | null;
  /** 资料来源的设备目录选择UUID；代码或旧资料省略。 */
  directorySelectionId?: string | null;
}
/** @param page 从1开始 @param keyword 可选搜索词，省略或空串搜索全部当前授权记录；最多120字符 @param systemId 可选可读系统UUID，省略不筛选且不继承来源权 @param state 可选精确尝试状态，空串不过滤 @returns 本人逆向任务分页 @throws {ApiFailure} 身份或响应契约不合法 */
export async function listAnalyses(page: number, keyword = '', systemId = '', state = '') {
  return parsePlatform(
    'AnalysisPage',
    await request(
      `/api/v1/analyses?page=${page}&keyword=${encodeURIComponent(keyword)}&systemId=${encodeURIComponent(systemId)}&state=${encodeURIComponent(state)}`,
    ),
  );
}
/** @param input 全部明确业务输入，不含模型配置 @returns 新任务或同幂等原任务 @throws {ApiFailure} 无权限/来源变化/参数或幂等冲突 */
export async function createAnalysis(input: AnalysisInput) {
  return parsePlatform('AnalysisTask', await write('/api/v1/analyses', 'POST', input));
}
/** @param id 本人任务UUID @returns 当前固定范围与尝试 @throws {ApiFailure} 不存在/非本人404 */
export async function getAnalysis(id: string) {
  return parsePlatform('AnalysisTask', await request(`/api/v1/analyses/${encodeURIComponent(id)}`));
}
/** @param id 本人任务UUID @param revision 控制版本 @param retry true手动重试false取消 @returns 最新任务 @throws {ApiFailure} 版本冲突/授权失效/终态不能修改 */
export async function controlAnalysis(id: string, revision: number, retry: boolean) {
  return parsePlatform(
    'AnalysisTask',
    await write(
      `/api/v1/analyses/${encodeURIComponent(id)}/${retry ? 'retry' : 'cancel'}`,
      'POST',
      { revision },
    ),
  );
}

/** @param id 当前可读候选 @param path 清单资产精确路径 @returns 纯文本封套，不能作为HTML插入 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getCandidateContent(id: string, path: string) {
  return parsePlatform(
    'CandidateContent',
    await request(
      `/api/v1/candidates/${encodeURIComponent(id)}/content?path=${encodeURIComponent(path)}`,
    ),
  );
}
/** @param candidateId 本人候选 @param keyword 审核人姓名搜索 @param page 起始1页码 @returns 最多20名当前可选审核人 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function listReviewers(candidateId: string, keyword: string, page: number) {
  const value = await request(
    `/api/v1/reviews/reviewers?candidateId=${encodeURIComponent(candidateId)}&keyword=${encodeURIComponent(keyword)}&page=${page}`,
  );
  if (!Array.isArray(value) || value.length > 20) throw new Error('审核人响应不合法');
  return value.map((row) => parsePlatform('Reviewer', row));
}
/** @param candidateId 本人候选 @param reviewerId 明确本人或其他成员 @param requestId 输入不变的幂等键 @returns 新审核或原幂等结果 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function submitReview(candidateId: string, reviewerId: string, requestId: string) {
  return parsePlatform(
    'Review',
    await write('/api/v1/reviews', 'POST', { candidateId, reviewerId, requestId }),
  );
}
/** @param systemId 系统范围 @param field 可选审核搜索字段 @param scope 审核范围，省略ALL；不扩大对象权限 @param candidateId 可选成果UUID，省略不筛选 @param page 起始1 @param keyword 可选搜索词，省略或空串搜索全部当前授权记录；最多120字符 @returns 当前可见审核分页，不包含隐藏计数 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function listReviews(
  page: number,
  keyword = '',
  scope = 'ALL',
  candidateId = '',
  systemId = '',
  field = 'ALL',
) {
  return parsePlatform(
    'ReviewPage',
    await request(
      `/api/v1/reviews?page=${page}&keyword=${encodeURIComponent(keyword)}&scope=${encodeURIComponent(scope)}&candidateId=${encodeURIComponent(candidateId)}&systemId=${encodeURIComponent(systemId)}&field=${encodeURIComponent(field)}`,
    ),
  );
}
/** @param id 当前可见审核 @returns 最新快照与控制版本 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getReview(id: string) {
  return parsePlatform('Review', await request(`/api/v1/reviews/${encodeURIComponent(id)}`));
}
/** @param id 当前可见审核 @returns 已生成审核版本的资产清单；未显式生成时仍读原候选，不授予原包下载权 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getReviewReport(id: string) {
  return parsePlatform(
    'CandidateReport',
    await request(`/api/v1/reviews/${encodeURIComponent(id)}/report`),
  );
}
/** @param id 当前可见审核 @param path 清单资产路径 @returns IO后重新授权的纯文本 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getReviewContent(id: string, path: string) {
  return parsePlatform(
    'CandidateContent',
    await request(
      `/api/v1/reviews/${encodeURIComponent(id)}/content?path=${encodeURIComponent(path)}`,
    ),
  );
}
/** @param id 受派审核UUID @param revision 期望版本 @param decision 确认/驳回 @param comment 审核依据1至2000字符 @returns 当前决定；不修改原包或发布 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function decideReview(
  id: string,
  revision: number,
  decision: 'CONFIRMED' | 'REJECTED',
  comment: string,
) {
  return parsePlatform(
    'Review',
    await write(`/api/v1/reviews/${encodeURIComponent(id)}/decide`, 'POST', {
      revision,
      decision,
      comment,
    }),
  );
}

/** @param id 本人已确认的旧审核UUID @param revision 当前审核版本 @param comment 整包条目确认依据，不为空 @returns 已显式生成审核副本的状态，不改变旧发布 @throws {ApiFailure} 当前权限、版本、原包或对象存储失败时拒绝 */
export async function migrateReviewArtifact(id: string, revision: number, comment: string) {
  return parsePlatform(
    'Review',
    await write(`/api/v1/reviews/${encodeURIComponent(id)}/artifact`, 'POST', {
      revision,
      decision: 'CONFIRMED',
      comment,
    }),
  );
}
/** @param id 当前企业来源 @param revision 最新配置版本 @param enabled 明确启停 @returns 新配置，实际变化使旧来源授权失效 @throws {ApiFailure} 无启停动作403或配置冲突409 */
export async function setSourceStatus(id: string, revision: number, enabled: boolean) {
  return parsePlatform(
    'Source',
    await write(`/api/v1/sources/${encodeURIComponent(id)}/status`, 'PUT', { revision, enabled }),
  );
}

/** 创建就绪检查的明确范围，不包含模型配置。 */
export interface ReadinessInput {
  /** 本次固定执行CLI；省略仅兼容历史Claude请求，不包含模型设置。 */
  agentId?: string;
  /** 当前本人设备UUID。 */
  deviceId: string;
  /** 明确INCLUDE或NONE，未选择不提交。 */
  documentsChoice: string;
  /** 当前来源标识、配置版本和唯一别名。 */
  sources: AnalysisInput['sources'];
}
/** @param input 本人设备、显式资料选择与来源版本 @returns 120秒建议性检查，不创建任务 @throws {ApiFailure} 无权、版本变化或已有检查 */
export async function createReadiness(input: ReadinessInput) {
  return parsePlatform('Readiness', await write('/api/v1/readiness', 'POST', input));
}
/** @param id 本人检查UUID @returns 重新核验当前授权的短期状态 @throws {ApiFailure} 来源撤权或配置变化时拒绝 */
export async function getReadiness(id: string) {
  return parsePlatform('Readiness', await request(`/api/v1/readiness/${encodeURIComponent(id)}`));
}

/** @returns 固定页面受控配置 @throws {ApiFailure} 缺少menu.read */
export async function listMenus() {
  const value = await request('/api/v1/menus');
  if (!Array.isArray(value)) throw new ApiFailure(0, '菜单响应格式错误');
  return value.map((row) => parsePlatform('MenuSetting', row));
}
/** @param row 已注册菜单当前配置 @returns 更新后配置 @throws {ApiFailure} 权限、未知页面或版本冲突 */
export async function saveMenu(row: import('@c2k/contracts').MenuSetting) {
  return parsePlatform(
    'MenuSetting',
    await write(`/api/v1/menus/${encodeURIComponent(row.path.slice(1))}`, 'PUT', {
      title: row.title,
      group: row.group,
      sortOrder: row.sortOrder,
      visible: row.visible,
      revision: row.revision,
    }),
  );
}
/** @returns 固定目录及企业显示配置 @throws {ApiFailure} 缺少menu.read */
export async function listMenuGroups() {
  const value = await request('/api/v1/menu-groups');
  if (!Array.isArray(value)) throw new ApiFailure(0, '目录响应格式错误');
  return value.map((row) => parsePlatform('MenuGroupSetting', row));
}
/** @param row 已注册目录显示配置 @returns 更新后目录 @throws {ApiFailure} 权限、未知目录或版本冲突 */
export async function saveMenuGroup(row: import('@c2k/contracts').MenuGroupSetting) {
  return parsePlatform(
    'MenuGroupSetting',
    await write(`/api/v1/menu-groups/${encodeURIComponent(row.group)}`, 'PUT', {
      title: row.title,
      sortOrder: row.sortOrder,
      visible: row.visible,
      revision: row.revision,
    }),
  );
}

/** @returns 当前本人资料 @throws {ApiFailure} 身份过期或会话锁定 */
export async function getProfile() {
  return parsePlatform('Profile', await request('/api/v1/profile'));
}
/** @param displayName 本人显示名称 @param revision 最新资料版本 @returns 已保存的本人资料 @throws {ApiFailure} 身份、字段或旧版本失败 */
export async function updateProfile(displayName: string, revision: number) {
  return parsePlatform('Profile', await write('/api/v1/profile', 'PUT', { displayName, revision }));
}
/** @param currentPassword 本次旧密码，不持久化 @param newPassword 本次新密码，不持久化 @returns 成功后当前和其他旧会话失效 @throws {ApiFailure} 旧密码、密码规则或身份不符 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await write('/api/v1/profile/password', 'POST', { currentPassword, newPassword });
}
/** @returns 当前有效主体的最小锁状态 @throws {ApiFailure} 身份无效时401，不创建新身份 */
export async function getLockState() {
  return parsePlatform('LockState', await request('/api/v1/auth/lock-state'));
}
/** @returns 当前会话锁定状态 @throws {ApiFailure} 身份或CSRF失败 */
export async function lockSession() {
  return parsePlatform('LockState', await write('/api/v1/auth/lock', 'POST', {}));
}
/** @param password 当前主体密码，只用于本次请求 @returns 解锁后的状态 @throws {ApiFailure} 密码错误、身份过期或限速 */
export async function unlockSession(password: string) {
  return parsePlatform('LockState', await write('/api/v1/auth/unlock', 'POST', { password }));
}

/** @param id 成果UUID @returns 当前可读业务摘要，不读取原包正文 @throws {ApiFailure} 无权404或动作403 */
export async function getCandidateSummary(id: string) {
  return parsePlatform(
    'CandidateSummary',
    await request(`/api/v1/candidates/${encodeURIComponent(id)}/summary`),
  );
}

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
/** @param items 最多500条无凭证来源元数据 @returns 新建/复用数量和稳定UUID @throws {ApiFailure} 任一配置冲突则整批回滚 */
export async function importSourceMetadata(items: SourceInput[]) {
  return parsePlatform('SourceImport', await write('/api/v1/sources/import', 'POST', items));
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

/** @param id 当前本人逆向任务UUID @param after 已读片段序号，默认0 @param attemptId 可选历史尝试UUID，省略读取当前尝试 @returns 指定尝试最多200个Agent输出片段，按设备序号递增 @throws {ApiFailure} 当前动作、来源授权或响应结构无效，不保留旧事件 */
export async function executionEvents(id: string, after = 0, attemptId?: string) {
  const rows = await request(
    `/api/v1/analyses/${encodeURIComponent(id)}/events?after=${after}${attemptId ? `&attemptId=${encodeURIComponent(attemptId)}` : ''}`,
  );
  if (!Array.isArray(rows) || rows.length > 200) throw new ApiFailure(0, '执行事件响应无效');
  return rows.map((row) => parsePlatform('ExecutionEvent', row));
}

/** @param id 当前所有者设备UUID @returns 最后一次安全CLI发现快照，不含路径和模型配置 @throws {ApiFailure} 非本人404、无动作403、响应非法时拒绝 */
export async function deviceRuntimes(id: string) {
  return parsePlatform(
    'AgentInventory',
    await request(`/api/v1/devices/${encodeURIComponent(id)}/runtimes`),
  );
}

/** @param id 本人本次配对UUID @returns 不带原码的实际兑换设备确认 @throws {ApiFailure} 非本人404、无动作403或响应无效时拒绝 */
export async function pairingStatus(id: string) {
  return parsePlatform(
    'PairingStatus',
    await request(`/api/v1/devices/pairings/${encodeURIComponent(id)}`),
  );
}
/**
 * 为本人设备创建资料目录选择请求；设备运行时在终端所在桌面弹出系统目录选择器。
 * @param deviceId 本人设备UUID，不为空
 * @param sourceId 已授权资料类型来源UUID，不为空
 * @param revision 当前来源配置版本，非负
 * @returns 新请求状态，不包含本机路径
 * @throws {ApiFailure} 身份、设备、资料、权限或版本失败
 */
export async function createDirectorySelection(
  deviceId: string,
  sourceId: string,
  revision: number,
): Promise<DirectorySelection> {
  return parsePlatform(
    'DirectorySelection',
    await write('/api/v1/directory-selections', 'POST', { deviceId, sourceId, revision }),
  );
}
/**
 * @param id 目录选择请求UUID
 * @returns 当前待选择、完成或失败状态，不包含本机路径
 * @throws {ApiFailure} 身份、权限或非本人请求失败
 */
export async function getDirectorySelection(id: string): Promise<DirectorySelection> {
  return parsePlatform(
    'DirectorySelection',
    await request(`/api/v1/directory-selections/${encodeURIComponent(id)}`),
  );
}

/** @param id 已授权目标UUID，不可为空 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteSystem(id: string): Promise<void> {
  await write(`/api/v1/systems/${encodeURIComponent(id)}`, 'DELETE');
}
/** @param id 已授权目标UUID，不可为空 @param revision 用户确认的非负修订次数 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteSource(id: string, revision: number): Promise<void> {
  await write(`/api/v1/sources/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE');
}
/** @param id 已授权目标UUID，不可为空 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteMember(id: string): Promise<void> {
  await write(`/api/v1/members/${encodeURIComponent(id)}`, 'DELETE');
}
/** @param id 已授权目标UUID，不可为空 @param revision 用户确认的非负修订次数 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteWorkorder(id: string, revision: number): Promise<void> {
  await write(`/api/v1/workorders/${encodeURIComponent(id)}?revision=${revision}`, 'DELETE');
}
/** @param id 已授权目标UUID，不可为空 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteCandidate(id: string): Promise<void> {
  await write(`/api/v1/candidates/${encodeURIComponent(id)}`, 'DELETE');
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

/** 平台嵌入设置复用源契约，凭证不属于公开字段。 */
export type EmbeddingSettings = import('@c2k/contracts').EmbeddingSettings;
/** 平台模型配置写入契约，凭证只提交不读取。 */
export interface EmbeddingSettingsInput extends Partial<EmbeddingSettings> {
  /** 当前配置版本，提交时从已读取设置取得。 */
  revision: number;
  /** 专用模型凭证；留空仅在端点未改变时保留原绑定。 */
  secret?: string;
}
/** @returns 部署模型设置白名单 @throws {ApiFailure} 无动作或网络失败 */
export async function getEmbeddingSettings(): Promise<EmbeddingSettings> {
  return parsePlatform('EmbeddingSettings', await request('/api/v1/embedding-settings'));
}
/** @param values 配置白名单及只写密钥，空串保持 @param test 是否仅测试固定文本 @returns 保存或测试后的公开设置 @throws {ApiFailure} 输入、权限、版本或模型失败 */
export async function saveEmbeddingSettings(
  values: EmbeddingSettingsInput,
  test = false,
): Promise<EmbeddingSettings> {
  const { secretConfigured: ignored, ...input } = values;
  void ignored;
  return parsePlatform(
    'EmbeddingSettings',
    await write('/api/v1/embedding-settings' + (test ? '/test' : ''), test ? 'POST' : 'PUT', input),
  );
}

/** @returns 系统内置模型的实际安装状态，不下载模型 @throws {ApiFailure} 身份或管理动作不满足时拒绝 */
export async function getBuiltinEmbeddingModels() {
  const values = await request('/api/v1/embedding-settings/models');
  if (!Array.isArray(values)) throw new ApiFailure(0, '内置模型目录响应无效');
  return values.map((value) => parsePlatform('BuiltinEmbeddingModel', value));
}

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
/** @param sessionId 本人会话UUID @param id 消息幂等UUID，网络失败后复用 @param content 用户本次明确输入 @returns 排队后的持久化会话 @throws {ApiFailure} 在途冲突、权限或网络失败。 */
export async function sendMainbotMessage(sessionId: string, id: string, content: string) {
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

/** @param id 目标普通成员标识 @param ldapUid 首次绑定的工号 @returns 绑定成功后无正文 @throws {ApiFailure} 授权不足或身份冲突 */
export async function bindEmployee(id: string, ldapUid: string) {
  await write(`/api/v1/members/${encodeURIComponent(id)}/ldap`, 'PUT', { ldapUid });
}

/** @param id 本人历史会话标识 @returns 删除后无正文 @throws {ApiFailure} 无权、执行中或网络失败 */
export async function deleteMainbotSession(id: string): Promise<void> {
  await write(`/api/v1/mainbot/sessions/${encodeURIComponent(id)}`, 'DELETE');
}

/** 已发布知识包对应的仓库检查状态；状态只代表最后一次设备检查。 */
export interface UpdateStatus {
  /** 系统内稳定的知识包标识。 */ packageId: string;
  /** 业务知识包名。 */ name: string;
  /** 检查使用的不可变发布基线。 */ originReleaseId: string;
  /** 正在执行、检查结果或需要全量校准。 */ state:
    | 'DRAFT'
    | 'UNCHECKED'
    | 'CHECKING'
    | 'CHANGED'
    | 'CURRENT'
    | 'CALIBRATE'
    | 'RUNNING'
    | 'FAILED';
  /** 各仓库的变化文件数合计。 */ changedFiles: number;
  /** 最近一次检查时间，未检查为空串。 */ checkedAt: string;
  /** 当前用户有权查看的工单标识，可空。 */ workorderId: string;
  /** 服务端受控诊断信息。 */ message: string;
  /** 是否具有重建历史工单范围的条件。 */ canCalibrate: boolean;
  /** 同仓库且有权限检查的其他系统。 */ relatedSystems?: string[];
}
/** 用户发起的单包操作，按知识包分别提交并标记失败。 */
export interface UpdateRequest {
  /** 所选知识包。 */ packageId: string;
  /** 当前本人设备。 */ deviceId: string;
  /** 设备上的执行器。 */ agentId: string;
  /** 仅检查、增量执行或显式全量校准。 */ mode: 'CHECK' | 'UPDATE' | 'CALIBRATE';
  /** 操作的幂等标识。 */ requestId: string;
}
/** @param value 未验证的 JSON @returns 仅保留非数组对象 @throws {Error} 响应不是对象 */
function updateObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('更新响应无效');
  return value as Record<string, unknown>;
}
/** @param value 单包检查结果 @returns 合法检查状态 @throws {Error} 非法字段或未知状态 */
function updateRow(value: unknown): UpdateStatus {
  const row = updateObject(value);
  if (
    !['packageId', 'name', 'originReleaseId', 'checkedAt', 'workorderId', 'message', 'state'].every(
      (key) => typeof row[key] === 'string',
    ) ||
    !row.packageId ||
    ![
      'DRAFT',
      'UNCHECKED',
      'CHECKING',
      'CHANGED',
      'CURRENT',
      'CALIBRATE',
      'RUNNING',
      'FAILED',
    ].includes(String(row.state)) ||
    !Number.isSafeInteger(row.changedFiles) ||
    typeof row.canCalibrate !== 'boolean' ||
    (row.relatedSystems !== undefined &&
      (!Array.isArray(row.relatedSystems) ||
        !row.relatedSystems.every((name) => typeof name === 'string')))
  )
    throw new Error('知识更新状态无效');
  return value as UpdateStatus;
}
/** @param collectionId 当前系统知识库 @returns 服务端授权的知识包状态列表 @throws {ApiFailure|Error} 身份、授权或契约无效 */
export async function updateStatuses(collectionId: string): Promise<UpdateStatus[]> {
  const rows = await request(`/api/v1/incremental/${encodeURIComponent(collectionId)}/status`);
  if (!Array.isArray(rows)) throw new Error('检查结果无效');
  return rows.map(updateRow);
}
/** @param collectionId 系统知识库 @param input 本次操作参数 @returns 任务受理结果，不等同于发布成功 @throws {ApiFailure|Error} CSRF失效、任务不可派发或响应非法 */
export async function runUpdate(collectionId: string, input: UpdateRequest): Promise<UpdateStatus> {
  return updateRow(
    await write(`/api/v1/incremental/${encodeURIComponent(collectionId)}/run`, 'POST', input),
  );
}
/** 不可变的候选版本变更；不执行正文中的标记。 */
export interface KnowledgeDiff {
  /** 全量、增量或校准。 */ mode: 'FULL' | 'UPDATE' | 'CALIBRATE';
  /** 绑定知识包，非增量可为空。 */ packageId: string;
  /** 与发布基线比较的变更。 */ changes: KnowledgeChange[];
}
/** 单文件差异；旧值和新值均使用服务端授权的可读投影。 */
export interface KnowledgeChange {
  /** 相对于知识包根目录的路径。 */ path: string;
  /** 变更类型。 */ action: 'ADD' | 'UPDATE' | 'DELETE';
  /** 旧内容，新增时为空。 */ before: string;
  /** 新内容，删除时为空。 */ after: string;
}
/** @param candidateId 当前候选标识 @param reviewId 审核入口必须传受派审核标识 @returns 经鉴权的差异 @throws {ApiFailure|Error} 失权、版本不符或契约损坏 */
export async function knowledgeDiff(
  candidateId: string,
  reviewId?: string,
): Promise<KnowledgeDiff> {
  const row = updateObject(
    await request(
      `/api/v1/incremental/diff/${encodeURIComponent(candidateId)}${reviewId ? `?reviewId=${encodeURIComponent(reviewId)}` : ''}`,
    ),
  );
  if (
    !['FULL', 'UPDATE', 'CALIBRATE'].includes(String(row.mode)) ||
    typeof row.packageId !== 'string' ||
    !Array.isArray(row.changes) ||
    row.changes.some((value) => {
      const change = updateObject(value);
      return (
        !['ADD', 'UPDATE', 'DELETE'].includes(String(change.action)) ||
        !['path', 'before', 'after'].every((key) => typeof change[key] === 'string')
      );
    })
  )
    throw new Error('知识差异格式不正确');
  return row as unknown as KnowledgeDiff;
}
/** 更新策略写入字段，密钥只发送用户本次输入的值。 */
export interface UpdatePolicyInput {
  /** 手动、每日或 GitLab 推送。 */ trigger: 'MANUAL' | 'DAILY' | 'WEBHOOK';
  /** 更新时只标记、建草稿或执行。 */ action: 'NOTIFY' | 'DRAFT' | 'RUN';
  /** 北京时间 HH:mm。 */ time: string;
  /** 由策略所有者明确指定的设备。 */ deviceId: string;
  /** 设备 CLI。 */ agentId: string;
  /** 并发版本，保存时必须匹配。 */ revision: number;
  /** GitLab Webhook 密钥，留空不更换。 */ secret?: string;
}
/** 展示的策略不应包含密钥。 */
export interface UpdatePolicy extends Omit<UpdatePolicyInput, 'secret'> {
  /** 是否配置 Webhook 密钥。 */ configured: boolean;
  /** 服务端最近状态。 */ state: string;
}
/** @param systemId 管理中的系统 @param input 省略时读取，传入时使用当前CSRF保存 @returns 公开策略状态 @throws {ApiFailure|Error} 权限、并发冲突、配置或响应错误 */
export async function knowledgeUpdatePolicy(
  systemId: string,
  input?: UpdatePolicyInput,
): Promise<UpdatePolicy> {
  const path = `/api/v1/knowledge/update-policy/${encodeURIComponent(systemId)}`;
  const row = updateObject(input ? await write(path, 'PUT', input) : await request(path));
  if (
    !['MANUAL', 'DAILY', 'WEBHOOK'].includes(String(row.trigger)) ||
    !['NOTIFY', 'DRAFT', 'RUN'].includes(String(row.action)) ||
    !['time', 'deviceId', 'agentId', 'state'].every((key) => typeof row[key] === 'string') ||
    typeof row.configured !== 'boolean' ||
    !Number.isSafeInteger(row.revision) ||
    'secret' in row
  )
    throw new Error('更新策略格式不正确');
  return row as unknown as UpdatePolicy;
}
