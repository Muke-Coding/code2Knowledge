/** 后台专用入口；仅由CLI经IPC启动，复用相同租约、互斥与取消语义，不读取个人模型账号。 */
import { start } from './daemon.js';
import { runtimeHome } from './store.js';

/**
 * 完成后台接入握手；接管前父进程断开则取消，接管后允许终端退出。
 * @returns 运行时停止并清理；失败仅通过固定IPC消息及退出码报告，不输出异常正文。
 */
async function run(): Promise<void> {
  if (!process.send || !process.connected) {
    process.exitCode = 1;
    return;
  }
  const controller = new AbortController();
  let ready = false,
    accepted = false;
  let accept: (() => void) | undefined;
  /** @returns 父进程未接管便消失时取消本实例，不通过共享停止标记干扰并发实例。 */
  function disconnected(): void {
    if (!accepted) controller.abort();
  }
  /** @param message 父CLI固定协议字符串，不接受任意命令或配置。 @returns 确认后台接管，不修改设备授权。 */
  function message(message: unknown): void {
    if (message === 'accept' && ready && !accepted && process.connected) {
      accepted = true;
      process.send?.('started', (error: Error | null) => {
        if (error) {
          accepted = false;
          controller.abort();
        } else accept?.();
      });
    }
  }
  process.on('disconnect', disconnected);
  process.on('message', message);
  try {
    // 首次心跳后暂停领取任务，直到父CLI接管且确认消息写入成功；失联则拒绝门槛并进入清理。
    await start(runtimeHome(), false, {
      signal: controller.signal,
      onReady: () =>
        new Promise<void>((resolve, reject) => {
          /** @returns 握手取消时解除等待，允许daemon finally清理互斥和锁文件。 */
          function abort(): void {
            reject(new Error('后台接管已取消'));
          }
          if (controller.signal.aborted) {
            abort();
            return;
          }
          controller.signal.addEventListener('abort', abort, { once: true });
          accept = () => {
            controller.signal.removeEventListener('abort', abort);
            resolve();
          };
          ready = true;
          if (process.connected)
            process.send?.('ready', (error: Error | null) => {
              if (error) controller.abort();
            });
          else controller.abort();
        }),
    });
  } catch {
    process.exitCode = 1;
    if (process.connected)
      process.send?.('failed', () => {
        if (process.connected) process.disconnect();
      });
  } finally {
    process.removeListener('disconnect', disconnected);
    process.removeListener('message', message);
    if (process.connected) process.disconnect();
  }
}
await run();
