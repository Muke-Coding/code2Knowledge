/** 设备本地批次检查点；只缓存通过校验的阅读笔记，固定来源、任务范围和模型身份变化后不复用。 */
import { createHash, randomUUID } from 'node:crypto';
import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  lstatSync,
} from 'node:fs';
import { join, dirname } from 'node:path';
import { currentAgentTask } from './agent-task-context.js';
import type { GeneratedAsset } from './agent-execution.js';
import { windowsPrivate } from './windows-security.js';
import { privateDirectory } from './store.js';
/** 本机检查点最多保存七天；读取时仍须重新校验业务契约和当前授权。 */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** @param prompt 当前完整批次材料及固定约束 @returns 当前任务输入对应的私有文件；未启用返回undefined */
export function checkpointPath(prompt: string): string | undefined {
  const task = currentAgentTask();
  const checkpoint = task?.checkpoint;
  if (!checkpoint || !task?.identityFingerprint) return undefined;
  const key = createHash('sha256')
    .update(checkpoint.fingerprint)
    .update(task.identityFingerprint)
    .update(prompt)
    .digest('hex');
  try {
    return join(privateDirectory(checkpoint.directory), key + '.json');
  } catch {
    return undefined;
  }
}
/** @param path 固定摘要命名的本机文件 @param maximumBytes 缓存读取内存窗口，默认单批512KiB，结构化草稿使用16MiB；超出仅停用缓存 @returns 有界完整资产；过期、损坏、不安全或不存在返回undefined，不影响正常重新计算 */
export function readCheckpoint(path: string, maximumBytes = 524288): GeneratedAsset[] | undefined {
  let fd: number | undefined;
  try {
    if (process.platform === 'win32') windowsPrivate(path);
    fd = openSync(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > maximumBytes ||
      Date.now() - stat.mtimeMs > RETENTION_MS ||
      (process.platform !== 'win32' &&
        ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()))
    )
      return undefined;
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) break;
      offset += count;
    }
    if (offset !== stat.size) return undefined;
    const value: unknown = JSON.parse(bytes.subarray(0, offset).toString('utf8'));
    if (
      !Array.isArray(value) ||
      value.length > 2 ||
      value.some(
        (item) => !item || typeof item.path !== 'string' || typeof item.content !== 'string',
      )
    )
      return undefined;
    return value as GeneratedAsset[];
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
/** @param path 已授权私有检查点文件 @param files 完整且通过当前批次校验的资产 @returns 原子保存；最多32MiB，过期文件按需清理，失败由调用方降级为无检查点 */
export function writeCheckpoint(path: string, files: GeneratedAsset[]): void {
  const directory = privateDirectory(join(path, '..'));
  const bytes = pruneCheckpoints(directory);
  const data = JSON.stringify(files);
  if (bytes + Buffer.byteLength(data) > 32 * 1024 * 1024) return;
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, data, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    try {
      unlinkSync(temporary);
    } catch {
      /* 正常原子重命名后临时文件不存在。 */
    }
  }
}

/** @param directory 当前任务目录 @returns 清理共享缓存根各任务过期笔记与遗留临时文件后的总字节；拒绝遍历链接或未知命名 */
function pruneCheckpoints(directory: string): number {
  const parent = dirname(directory);
  const directories = [directory];
  if (parent.endsWith('analysis-checkpoints')) {
    privateDirectory(parent);
    for (const name of readdirSync(parent)) {
      if (!/^[a-f0-9-]{36}$/.test(name)) continue;
      const child = join(parent, name);
      if (
        child === directory ||
        !lstatSync(child).isDirectory() ||
        lstatSync(child).isSymbolicLink()
      )
        continue;
      try {
        directories.push(privateDirectory(child));
      } catch {
        /* 不删除不安全目录，只停用这些旧缓存。 */
      }
    }
  }
  let bytes = 0;
  for (const root of directories)
    for (const name of readdirSync(root)) {
      if (!/^[a-f0-9]{64}\.json(?:\.[a-f0-9-]{36}\.tmp)?$/.test(name)) continue;
      const file = join(root, name);
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink()) continue;
      const age = Date.now() - stat.mtimeMs;
      if (age > RETENTION_MS || (name.endsWith('.tmp') && age > 3600000)) unlinkSync(file);
      else bytes += stat.size;
    }
  return bytes;
}
/** @param home 已配对设备私有根 @param taskId 当前平台任务UUID @returns 可用的本地检查点目录；缓存不可用返回undefined，不阻断逆向或遗留材料 */
export function prepareCheckpointDirectory(home: string, taskId: string): string | undefined {
  try {
    if (!/^[a-f0-9-]{36}$/.test(taskId)) return undefined;
    const root = privateDirectory(join(home, 'analysis-checkpoints'));
    const directory = privateDirectory(join(root, taskId));
    pruneCheckpoints(directory);
    return directory;
  } catch {
    return undefined;
  }
}
