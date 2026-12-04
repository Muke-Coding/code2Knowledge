/** 运行时隔离测试的异步HTTP夹具；不供生产监听使用，处理器异常必须使Node测试失败，不能被HTTP回调静默丢弃。 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/**
 * 包装合成HTTP处理器，显式回收失败响应并把异步断言异常交还Node测试运行器。
 * @param handler 只处理回环测试请求的异步函数；不得接入真实模型或生产凭证。
 * @returns 尚未监听的测试服务器；调用方必须在finally中关闭并等待释放端口。
 */
export function createAsyncTestServer(
  handler: (request: IncomingMessage, response: ServerResponse) => Promise<void>,
): Server {
  return createServer((request, response) => {
    void handler(request, response).catch((error: unknown) => {
      response.destroy();
      // next microtask的未捕获异常会被node:test记为失败，避免吞掉处理器中的断言。
      queueMicrotask(() => {
        throw error;
      });
    });
  });
}
