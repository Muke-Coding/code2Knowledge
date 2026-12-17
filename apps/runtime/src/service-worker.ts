/** 系统服务专用入口；与交互CLI共用领取、租约和取消逻辑，永久认证失败不由OS无限重启。 */
import { start } from './daemon.js';
import { runtimeHome, readDevice } from './store.js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ConnectionFailure } from './connection.js';
/**
 * OS直接托管的前台进程；临时断网由daemon重试，停机信号等待当前任务取消与清理。
 * @returns 进程结束；Windows/macOS永久配置/认证错误以0退出抑制KeepAlive，Linux以78阻止重启；意外错误以1允许OS恢复。
 */
async function run(): Promise<void> {
  const permanent = process.platform === 'linux' ? 78 : 0;
  try {
    const device = readDevice(runtimeHome());
    if (Date.parse(device.expiresAt) <= Date.now()) {
      process.exitCode = permanent;
      return;
    }
  } catch {
    process.exitCode = permanent;
    return;
  }
  const paused = join(runtimeHome(), 'windows-service.paused');
  if (process.platform === 'win32' && existsSync(paused)) return;
  const controller = new AbortController();
  const timer =
    process.platform === 'win32'
      ? setInterval(() => {
          if (existsSync(paused)) controller.abort();
        }, 500)
      : null;
  try {
    let switching = false;
    let pending = false;
    process.on('message', (value) => {
      if (value === 'upgrade') pending = true;
    });
    process.once('disconnect', () => controller.abort());
    await start(runtimeHome(), false, {
      signal: controller.signal,
      onReady: async () => {
        if (!process.send) return;
        // 主管进程解除启动超时后，才允许领取业务任务。
        await new Promise<void>((resolve) => {
          process.once('message', () => resolve());
          controller.signal.addEventListener('abort', () => resolve(), { once: true });
          process.send?.('ready');
        });
      },
      shouldUpgrade: () => (switching = pending),
    });
    if (switching && !controller.signal.aborted) process.exitCode = 42;
  } catch (reason) {
    process.exitCode =
      controller.signal.aborted ||
      (reason instanceof ConnectionFailure && [401, 409].includes(reason.status))
        ? permanent
        : 1;
  } finally {
    if (timer) clearInterval(timer);
    if (process.connected) process.disconnect();
  }
}
await run();
