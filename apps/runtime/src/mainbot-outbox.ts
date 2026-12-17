/** Mainbot事件与完成回执的设备持久化补传；只重放已生成数据，不自动恢复模型计算。 */
import type { MainbotLease } from '@c2k/contracts';
import { mkdir, readdir, writeFile, rename, rm, access } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mainbotAck } from './mainbot-connection.js';
import { readLocalSecretFile } from './agent-profile.js';
import { ConnectionFailure } from './connection.js';
import { privateDirectory, type StoredDevice } from './store.js';
/** 当前daemon正在生成事件的轮次，补传循环不能并发消费其队列。 */
const active = new Set<string>();
/** 仅父协调器持有的轮次元数据，不含设备Bearer或模型身份。 */
interface MainbotOutboxMetadata {
  /** 配对平台origin，重配后不跨平台补传。 */
  server: string;
  /** 配对设备ID，重配后不复用轮次。 */
  deviceId: string;
  /** 完整领取快照；只保留平台协议，不含源码或宿主路径。 */
  lease: MainbotLease;
}
/** @param path 任务私有文件路径 @param value 已校验事件或元数据 @returns 原子保存；不把部分JSON视为成功 @throws {Error} 磁盘不可写 */
async function save(path: string, value: unknown): Promise<void> {
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
}
/** 一次轮次只重放安全规范化事件与固定终态，文件名顺序保证流式正文不重排。 */
export class MainbotOutbox {
  /** 本轮单调递增传输序号，不是总事件上限。 */
  private sequence = 0;
  /** 串行化补传，避免实时日志与终态同时重传、删除同一分片。 */
  private pending: Promise<void> = Promise.resolve();
  /** @param directory 当前轮次私有补传目录 @param device 当前设备身份只在内存持有 @param lease 平台当前独占轮次 */
  private constructor(
    private readonly directory: string,
    private readonly device: StoredDevice,
    private readonly lease: MainbotLease,
  ) {}
  /** @param home 设备私有根 @param device 当前设备 @param lease 当前独占租约 @returns 已落盘的轮次补传器 @throws {Error} 磁盘/权限失败 */
  static async create(
    home: string,
    device: StoredDevice,
    lease: MainbotLease,
  ): Promise<MainbotOutbox> {
    const directory = join(privateDirectory(join(home, 'mainbot-outbox')), lease.turnId);
    await mkdir(directory, { mode: 0o700 });
    await save(join(directory, 'metadata.json'), {
      server: device.server,
      deviceId: device.id,
      lease,
    });
    active.add(lease.turnId);
    return new MainbotOutbox(directory, device, lease);
  }
  /** @param event 唯一UUID的规范化分片 @returns 分片先持久化，再返回可独立补传文件 @throws {Error} 落盘失败 */
  async append(event: object): Promise<string> {
    const file = join(this.directory, String(this.sequence++).padStart(16, '0') + '.event.json');
    await save(file, event);
    return file;
  }
  /** @param file 当前轮次已落盘的事件文件 @returns 逐项鉴权成功后删除；ACK丢失可幂等重传 @throws {Error} 网络、授权或租约失败 */
  async send(file: string): Promise<void> {
    const event = JSON.parse(readLocalSecretFile(file, 32768).toString('utf8')) as Record<
      string,
      unknown
    >;
    if (!(await mainbotAck(this.device, this.lease, 'events', event)))
      throw new ConnectionFailure(409);
    await rm(file, { force: true });
  }
  /** @param state 本轮固定终态 @param error 已脱敏恢复提示 @returns 完成回执先落盘再发送，ACK丢失后只补传回执 @throws {Error} 网络或平台拒绝 */
  async complete(state: 'IDLE' | 'FAILED' | 'CANCELLED', error: string): Promise<void> {
    const file = join(this.directory, 'complete.json');
    let exists = false;
    try {
      await access(file);
      exists = true;
    } catch {
      /* 首次终态尚未落盘。 */
    }
    if (!exists) await save(file, { state, error });
    await this.replay();
  }
  /** @returns 按原始顺序补传所有规范化事件和已有完成回执；不触发模型、Git或业务写操作 */
  replay(): Promise<void> {
    const next = this.pending.then(() => this.flush());
    this.pending = next.catch(() => undefined);
    return next;
  }
  /** @returns 串行队列内执行一次真实补传，失败保留未ACK数据 */
  private async flush(): Promise<void> {
    const files = await readdir(this.directory);
    for (const file of files.filter((name) => /^\d+\.event\.json$/.test(name)).sort())
      await this.send(join(this.directory, file));
    if (files.includes('complete.json')) {
      const complete = JSON.parse(
        readLocalSecretFile(join(this.directory, 'complete.json'), 32768).toString('utf8'),
      ) as Record<string, unknown>;
      if (!(await mainbotAck(this.device, this.lease, 'complete', complete)))
        throw new ConnectionFailure(409);
      await rm(this.directory, { recursive: true, force: true });
    }
  }
  /** @returns 结束本轮生成，后续仅允许补传已落盘事件和固定终态 */
  release(): void {
    active.delete(this.lease.turnId);
  }
  /** @param home 设备私有根 @param device 当前配对身份 @returns 重放未确认事件；失效轮次隔离为rejected，不自动创建新轮次 @throws {ConnectionFailure} 设备身份401由daemon处理 */
  static async replayAll(home: string, device: StoredDevice): Promise<void> {
    const root = privateDirectory(join(home, 'mainbot-outbox'));
    for (const id of await readdir(root)) {
      if (!/^[a-f0-9-]{36}$/.test(id) || active.has(id)) continue;
      const directory = join(root, id);
      try {
        privateDirectory(directory);
        const value = JSON.parse(
          readLocalSecretFile(join(directory, 'metadata.json'), 32 * 1024 * 1024).toString('utf8'),
        ) as MainbotOutboxMetadata;
        if (
          value.server !== device.server ||
          value.deviceId !== device.id ||
          value.lease.turnId !== id ||
          !/^[A-Za-z0-9_-]{32,128}$/.test(value.lease.claimToken)
        )
          continue;
        await new MainbotOutbox(directory, device, value.lease).replay();
      } catch (error) {
        if (error instanceof ConnectionFailure && error.status === 401) throw error;
        if (error instanceof ConnectionFailure && [403, 404, 409].includes(error.status))
          await rename(directory, directory + '.rejected');
        // 网络或磁盘故障保留数据供后续轮次补传；不覆盖已执行业务结果。
      }
    }
  }
}
