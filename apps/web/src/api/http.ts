/** http 同源请求与响应契约。 */
import { parsePlatform } from '@c2k/contracts';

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
export async function request(path: string, options: RequestInit = {}): Promise<unknown> {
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
export async function write(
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
/** @param error 未知失败，允许null。 @returns 安全中文提示，不回显未知异常文本。 */
export function failureMessage(error: unknown): string {
  return error instanceof ApiFailure ? error.message : '响应格式不正确，请刷新后重试';
}
