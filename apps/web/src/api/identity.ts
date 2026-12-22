/** identity 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { type Session, type Member, parsePlatform } from '@c2k/contracts';
export type { LoginMethods } from '@c2k/contracts';

/** 本地登录凭证，仅在本次请求与表单内存在，不持久化。 */
export interface LoginValues {
  /** 部署内登录名，不为空。 */
  username: string;
  /** 本次密码，不为空，不记录。 */
  password: string;
}
/** @returns 服务端启用的登录方式，至少一种。 @throws {ApiFailure} 配置读取失败或响应非法时拒绝，不推测默认方式。 */
export async function getLoginMethods() {
  return parsePlatform('LoginMethods', await request('/api/v1/auth/methods'));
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
/** @param id 已授权目标UUID，不可为空 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteMember(id: string): Promise<void> {
  await write(`/api/v1/members/${encodeURIComponent(id)}`, 'DELETE');
}

/** @param id 目标普通成员标识 @param ldapUid 首次绑定的工号 @returns 绑定成功后无正文 @throws {ApiFailure} 授权不足或身份冲突 */
export async function bindEmployee(id: string, ldapUid: string) {
  await write(`/api/v1/members/${encodeURIComponent(id)}/ldap`, 'PUT', { ldapUid });
}
