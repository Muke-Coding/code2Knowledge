/** Mainbot独立轮询通道；正式逆向任务运行中仍可查询进度或提出取消确认，不占用正式任务槽。 */
import type { MainbotLease } from '@c2k/contracts';
import { setTimeout as delay } from 'node:timers/promises';
import { claimMainbot } from './mainbot-connection.js';
import { executeMainbot } from './mainbot-runner.js';
import { ConnectionFailure } from './connection.js';
import type { StoredDevice } from './store.js';
/** 通道边界仅包含领取与执行；合成验收可替换网络和Agent，不修改产品运行协议。 */
export interface MainbotLaneOperations {
  /** @param device 当前已配对设备 @returns 一个Mainbot轮次或空队列 */
  claim(device: StoredDevice): Promise<MainbotLease | null>;
  /** @param home 本机私有根 @param device 当前设备 @param lease 本轮租约 @param signal daemon停止信号 @returns 一轮完成或已落盘待补传 */
  execute(
    home: string,
    device: StoredDevice,
    lease: MainbotLease,
    signal: AbortSignal,
  ): Promise<void>;
}
/** 每台设备一个独立Mainbot计算槽；实例不管理正式预检或逆向的容量。 */
export class MainbotLane {
  /** 已领取且仍在执行的Mainbot轮次；升级应等它收敛。 */
  busy = false;
  /** @param operations 固定设备API与ACP执行器，缺省使用产品实现 */
  constructor(
    private readonly operations: MainbotLaneOperations = {
      claim: claimMainbot,
      execute: executeMainbot,
    },
  ) {}
  /** @param home 私有运行时根 @param device 已配对身份 @param signal 整个daemon的停止信号 @returns 持续轮询直到停止 @throws {ConnectionFailure} 身份失效必须使daemon停止 */
  async run(home: string, device: StoredDevice, signal: AbortSignal): Promise<void> {
    let reported = false;
    while (!signal.aborted) {
      try {
        const lease = await this.operations.claim(device);
        if (signal.aborted) return;
        if (lease?.available) {
          this.busy = true;
          try {
            await this.operations.execute(home, device, lease, signal);
          } finally {
            this.busy = false;
          }
        }
        reported = false;
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ConnectionFailure && error.status === 401) throw error;
        if (!reported) console.error('Mainbot连接暂不可用；正式任务继续运行，连接将自动重试。');
        reported = true;
      }
      try {
        await delay(10000, undefined, { signal });
      } catch (error) {
        if (!signal.aborted) throw error;
      }
    }
  }
}
