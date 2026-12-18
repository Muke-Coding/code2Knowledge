/** candidates 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { parsePlatform } from '@c2k/contracts';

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

/** @param id 当前可读候选 @param path 清单资产精确路径 @returns 纯文本封套，不能作为HTML插入 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getCandidateContent(id: string, path: string) {
  return parsePlatform(
    'CandidateContent',
    await request(
      `/api/v1/candidates/${encodeURIComponent(id)}/content?path=${encodeURIComponent(path)}`,
    ),
  );
}

/** @param id 成果UUID @returns 当前可读业务摘要，不读取原包正文 @throws {ApiFailure} 无权404或动作403 */
export async function getCandidateSummary(id: string) {
  return parsePlatform(
    'CandidateSummary',
    await request(`/api/v1/candidates/${encodeURIComponent(id)}/summary`),
  );
}
/** @param id 已授权目标UUID，不可为空 @returns 删除完成，无正文；服务端检查独立动作、对象与引用 @throws HTTP身份、权限、并发或引用冲突；不自动重试删除 */
export async function deleteCandidate(id: string): Promise<void> {
  await write(`/api/v1/candidates/${encodeURIComponent(id)}`, 'DELETE');
}
