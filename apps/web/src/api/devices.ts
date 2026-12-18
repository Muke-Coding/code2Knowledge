/** devices 同源请求与响应契约。 */
import { request, write } from './http';
import { type DirectorySelection, parsePlatform } from '@c2k/contracts';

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
