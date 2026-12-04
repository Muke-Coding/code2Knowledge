/** worker到daemon的有序IPC屏障；不采集材料或账号，调用方按原始分片等待回调以施加背压。 */
import { AnalysisFailure } from './analysis-failure.js';
/** 异步发送错误留待下一个背压屏障传播，定时刷新不得抛未捕获异常。 */
let failed = false;
/** @param message 有界规范化日志片段 @returns 同步入IPC队列，失败由背压屏障拒绝成功 */
export function publishWorkerMessage(message: object): void {
  if (!process.send) return;
  try {
    process.send(message, (error: Error | null) => {
      if (error) failed = true;
    });
  } catch {
    failed = true;
  }
}
/**
 * @param message 固定协议对象，不能含设备凭证
 * @returns IPC写完后完成；无IPC的独立适配器调用不回传日志
 * @throws {AnalysisFailure} IPC断开、发送失败或发送失败，禁止假成功
 */
export async function sendWorkerMessage(message: object): Promise<void> {
  if (failed) throw new AnalysisFailure('EXECUTION_LOG_FAILED');
  if (!process.send) return;
  await new Promise<void>((resolve, reject) => {
    try {
      process.send!(message, (error: Error | null) => {
        if (error || failed) reject(new AnalysisFailure('EXECUTION_LOG_FAILED'));
        else resolve();
      });
    } catch {
      reject(new AnalysisFailure('EXECUTION_LOG_FAILED'));
    }
  });
}
