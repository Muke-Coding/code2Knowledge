/** daemon专用诊断存储；不向模型子进程暴露设备根或凭证，原始stdout/stderr不上传平台。 */
import {
  appendFileSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  rmSync,
  writeFileSync,
  renameSync,
} from 'node:fs';
import { join } from 'node:path';
import { AnalysisFailure } from './analysis-failure.js';
import { privateDirectory } from './store.js';
/** 每个诊断段16MiB、每管道保留4段；只控制磁盘保留，不限制任务执行总量。 */
const diagnosticSegmentBytes = 16 * 1024 * 1024;
/** 按尝试隔离原始诊断；最多保留4个已结束尝试、7天，活动尝试不被清理。 */
export class ExecutionDiagnostics {
  /** 本次私有目录；不写入平台事件。 */
  private directory: string;
  /** 固定管道描述符，避免运行中路径被替换后跟随链接。 */
  private files: Record<'stdout' | 'stderr', number>;
  /** 两个管道共用的本机字节预算。 */
  private bytes = { stdout: 0, stderr: 0 };
  /** 目录已关闭时不再写入或重复关闭。 */
  private closed = false;
  /**
   * @param home 已验证的设备私有根，不传入worker
   * @param attemptId 平台尝试UUID，不接受任意相对路径
   * @returns 创建0600日志文件及0700目录，已存在时拒绝覆盖
   * @throws {AnalysisFailure} 目录权限、文件创建或保留策略执行失败
   */
  constructor(home: string, attemptId: string) {
    if (!/^[a-f0-9-]{36}$/i.test(attemptId)) throw new AnalysisFailure('EXECUTION_LOG_FAILED');
    try {
      const root = privateDirectory(join(home, 'execution-diagnostics'));
      prune(root);
      const target = join(root, attemptId);
      // privateDirectory会验证属主和链接；文件wx防止覆盖历史同一尝试。
      this.directory = privateDirectory(target);
      const stdout = openSync(
        join(target, 'stdout.log'),
        constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      try {
        this.files = {
          stdout,
          stderr: openSync(
            join(target, 'stderr.log'),
            constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
            0o600,
          ),
        };
      } catch {
        closeSync(stdout);
        throw new Error('diagnostics');
      }
    } catch {
      throw new AnalysisFailure('EXECUTION_LOG_FAILED');
    }
  }
  /**
   * @param stream 原始stdout或stderr，不能指定文件路径
   * @param data 原始IPC分片的标准Base64，单片不超过16KiB
   * @returns 按管道原字节写入本机，不转码、不静默截断
   * @throws {AnalysisFailure} 本机诊断超限、IPC无效或磁盘写入失败
   */
  append(stream: 'stdout' | 'stderr', data: string): void {
    const bytes = Buffer.from(data, 'base64');
    if (this.closed || !bytes.length || bytes.length > 16384 || bytes.toString('base64') !== data)
      throw new AnalysisFailure('EXECUTION_LOG_FAILED');
    try {
      if (!fstatSync(this.files[stream]).isFile()) throw new Error('diagnostics');
      if (this.bytes[stream] + bytes.length > diagnosticSegmentBytes) {
        closeSync(this.files[stream]);
        rmSync(join(this.directory, stream + '.3.log'), { force: true });
        for (let index = 2; index >= 0; index--) {
          const previous = join(
            this.directory,
            index === 0 ? stream + '.log' : stream + '.' + index + '.log',
          );
          try {
            renameSync(previous, join(this.directory, stream + '.' + (index + 1) + '.log'));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
        this.files[stream] = openSync(
          join(this.directory, stream + '.log'),
          constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
          0o600,
        );
        this.bytes[stream] = 0;
      }
      appendFileSync(this.files[stream], bytes);
      this.bytes[stream] += bytes.length;
    } catch {
      throw new AnalysisFailure('EXECUTION_LOG_FAILED');
    }
  }
  /** @returns 释放两个文件后标记保留起点，清理失败不改变任务结果
   * @throws {AnalysisFailure} 诊断文件关闭失败；调用方须在上传候选前检查并独立清理原料 */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    let failed = false;
    for (const descriptor of [this.files.stdout, this.files.stderr]) {
      try {
        closeSync(descriptor);
      } catch {
        failed = true;
      }
    }
    if (failed) throw new AnalysisFailure('EXECUTION_LOG_FAILED');
    try {
      writeFileSync(join(this.directory, 'completed'), '', { mode: 0o600, flag: 'wx' });
      prune(join(this.directory, '..'));
    } catch {
      /* 原任务事实不因清理失败改变。 */
    }
  }
}
/** @param root 私有诊断根 @returns 删除7天前或第5个及以后的已结束尝试，不跟随目录链接 @throws {Error} 私有根无法检查或清理 */
function prune(root: string): void {
  const entries = readdirSync(root)
    .filter((name) => /^[a-f0-9-]{36}$/i.test(name))
    .flatMap((name) => {
      const path = join(root, name),
        stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return [];
      try {
        const completed = lstatSync(join(path, 'completed'));
        return completed.isFile() && !completed.isSymbolicLink()
          ? [{ path, time: completed.mtimeMs }]
          : [];
      } catch {
        return Date.now() - stat.mtimeMs > 7 * 86400000 ? [{ path, time: stat.mtimeMs }] : [];
      }
    })
    .sort((a, b) => b.time - a.time);
  for (const [index, entry] of entries.entries())
    if (index >= 4 || Date.now() - entry.time > 7 * 86400000)
      rmSync(entry.path, { recursive: true, force: true });
}
