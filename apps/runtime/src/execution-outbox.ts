/** 设备执行日志持久化旁路；落盘与按序补传独立于Agent成败，不在内存累计整个任务日志。 */
import {
  appendFileSync,
  rmSync,
  statSync,
  closeSync,
  existsSync,
  openSync,
  readSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { reportExecutionEvent, ConnectionFailure } from './connection.js';
import { privateDirectory, type StoredDevice } from './store.js';
/** 日志归属及租约；不保存Bearer、源码路径或模型配置。 */
interface OutboxIdentity {
  /** 当前平台任务。 */
  taskId: string;
  /** 当前尝试。 */
  attemptId: string;
  /** 当前租约，服务端继续校验fence和权限。 */
  leaseId: string;
  /** 平台尝试序号。 */
  fence: number;
  /** 设备归属，防止重新配对后补传旧身份日志。 */
  deviceId: string;
  /** 原平台地址，不允许跨平台补传。 */
  server: string;
}
/** 每条日志的本机文件封套。 */
interface StoredEvent {
  /** 本尝试递增序号。 */
  sequence: number;
  /** 可读日志通道。 */
  stream: 'stdout' | 'stderr' | 'runtime';
  /** Base64字节，不解释成命令。 */
  data: string;
}
/** 本机日志队列；网络失败保留游标，成功确认后前移，重复提交由服务端幂等处理。 */
export class ExecutionOutbox {
  /** 本次私有文件目录。 */
  private directory: string;
  /** 原始日志文件。 */
  private file: string;
  /** 已确认的字节游标，不是总量额度。 */
  private offset = 0;
  /** 本进程下一个递增事件序号。 */
  private sequence = 0;
  /** 单飞网络请求，防止重叠补传乱序。 */
  private sending: Promise<void> | undefined;
  /** 服务端明确拒绝该尝试后停止补传。 */
  private rejected = false;
  /** @param home 设备私有根 @param device 当前配对身份，Bearer仅存内存 @param identity 平台固定任务身份 @param resume true读取已有队列，false创建新队列 */
  constructor(
    home: string,
    private device: StoredDevice,
    private identity: OutboxIdentity,
    resume = false,
  ) {
    if (!/^[a-f0-9-]{36}$/i.test(identity.attemptId)) throw new Error('尝试标识无效');
    this.directory = privateDirectory(
      join(privateDirectory(join(home, 'execution-outbox')), identity.attemptId),
    );
    this.file = join(this.directory, 'events.jsonl');
    if (!resume) {
      writeFileSync(join(this.directory, 'identity.json'), JSON.stringify(identity), {
        mode: 0o600,
        flag: 'wx',
      });
      writeFileSync(this.file, '', { mode: 0o600, flag: 'wx' });
    } else if (existsSync(join(this.directory, 'cursor'))) {
      this.offset = Number(readFileSync(join(this.directory, 'cursor'), 'utf8'));
      if (!Number.isSafeInteger(this.offset) || this.offset < 0) throw new Error('日志游标损坏');
    }
  }
  /** @param stream 固定日志通道 @param data 标准Base64，单片传输边界由IPC约定 @returns 日志先落盘，失败只标记诊断，不取消Agent */
  append(stream: StoredEvent['stream'], data: string): void {
    try {
      appendFileSync(this.file, JSON.stringify({ sequence: ++this.sequence, stream, data }) + '\n');
    } catch {
      // 日志磁盘故障独立于知识产物；设备服务可观察警告，禁止输出正文或身份。
      console.error('执行日志暂存失败；逆向继续，请检查设备磁盘。');
    }
  }
  /** @returns 标记执行器不再追加；确认全部日志后可回收队列，不删除待补传内容 */
  seal(): void {
    try {
      writeFileSync(join(this.directory, 'sealed'), '', { mode: 0o600 });
    } catch {
      /* 日志标记失败不改变业务结果。 */
    }
  }
  /** @returns 单飞提交一页最多200条；分页是调度公平性边界，不限制任务日志总量 */
  flush(): Promise<void> {
    if (this.sending) return this.sending;
    this.sending = this.sendPage().finally(() => {
      this.sending = undefined;
    });
    return this.sending;
  }
  /** @returns 从确认游标重放；连接失败不前移，失权后永久停止该尝试的传输 */
  private async sendPage(): Promise<void> {
    if (this.rejected) return;
    let descriptor: number | undefined;
    try {
      descriptor = openSync(this.file, 'r');
      for (let index = 0; index < 200; index++) {
        const buffer = Buffer.alloc(16384);
        const count = readSync(descriptor, buffer, 0, buffer.length, this.offset);
        const end = buffer.subarray(0, count).indexOf(10);
        if (end < 0) break;
        const event = JSON.parse(buffer.subarray(0, end).toString('utf8')) as StoredEvent;
        const ack = await reportExecutionEvent(
          this.device.server,
          this.device.token,
          this.identity.taskId,
          {
            attemptId: this.identity.attemptId,
            leaseId: this.identity.leaseId,
            fence: this.identity.fence,
            ...event,
          },
        );
        if (!ack.valid) {
          this.rejected = true;
          break;
        }
        this.offset += end + 1;
        writeFileSync(join(this.directory, 'cursor'), String(this.offset), { mode: 0o600 });
      }
    } catch (error) {
      if (error instanceof ConnectionFailure && [400, 401, 403, 404, 409].includes(error.status))
        this.rejected = true;
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
      try {
        if (
          this.rejected ||
          (existsSync(join(this.directory, 'sealed')) && this.offset === statSync(this.file).size)
        )
          rmSync(this.directory, { recursive: true, force: true });
      } catch {
        /* 队列清理失败不改变已确认的业务事实。 */
      }
    }
  }
}
/** @param home 设备私有根 @param device 当前配对身份 @returns 后台补传已落盘日志，每轮每尝试一页；失败不阻塞设备心跳或新任务 */
export async function replayExecutionOutboxes(home: string, device: StoredDevice): Promise<void> {
  const root = privateDirectory(join(home, 'execution-outbox'));
  for (const name of readdirSync(root)) {
    if (!/^[a-f0-9-]{36}$/i.test(name)) continue;
    try {
      const directory = privateDirectory(join(root, name));
      const identity = JSON.parse(
        readFileSync(join(directory, 'identity.json'), 'utf8'),
      ) as OutboxIdentity;
      if (identity.deviceId !== device.id || identity.server !== device.server) continue;
      await new ExecutionOutbox(home, device, identity, true).flush();
    } catch {
      /* 独立日志队列损坏不阻塞任务领取和设备心跳。 */
    }
  }
}
