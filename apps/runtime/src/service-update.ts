/** 只从已配对的 HTTPS 平台下载固定架构的公开分发包，独立于任务和设备认证。 */
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync, existsSync } from 'node:fs';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
const windows = process.platform === 'win32';
export const target = `${windows ? 'win' : process.platform}-${process.arch}`;
const prefix = `c2k-runtime-${target}`;
const digest = /^[a-f0-9]{64}$/;
/** 版本由构建机生成，设备时钟不参与版本排序。 */
export interface Build {
  /** 构建内容摘要标识。 */
  id: string;
  /** 构建时间戳，用于拒绝降级。 */
  builtAt: number;
}
/** 校验持久化版本信息，拒绝路径或未知版本。
 * @param root 已解压运行时根目录
 * @returns 通过校验的构建信息
 */
export function buildAt(root: string): Build {
  const value = JSON.parse(readFileSync(join(root, 'build.json'), 'utf8'));
  if (
    typeof value.id !== 'string' ||
    !digest.test(value.id) ||
    !Number.isSafeInteger(value.builtAt)
  )
    throw Error('运行时版本无效');
  return value;
}
/** 运行待切换版本自带的 Node。
 * @param root 已解压运行时根目录
 * @returns 当前系统对应的 Node 绝对路径
 */
export function binary(root: string): string {
  return windows ? join(root, 'node/node.exe') : join(root, 'node/bin/node');
}
/** 验证同平台、目标架构、版本及完整归档摘要后才解压。
 * @param server 已配对平台地址
 * @param store 私有更新存储目录
 * @param current 当前构建版本
 * @param signal 服务终止信号
 * @param request 下载请求实现
 * @returns 已校验新版本目录，无需更新时为空
 */
export async function stage(
  server: string,
  store: string,
  current: Build,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<string | undefined> {
  const origin = new URL(server);
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.href !== origin.origin + '/'
  )
    return;
  /** 下载公开分发文件，不携带设备凭证。
   * @param suffix 文件扩展名
   * @param timeout 请求超时毫秒数
   * @returns 已确认成功且带正文的响应
   */
  const download = async (suffix: string, timeout: number) => {
    const response = await request(`${origin.origin}/downloads/${prefix}.${suffix}`, {
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
    if (!response.ok || !response.body) throw Error('更新文件不可用');
    return response;
  };
  const release = (await (await download('json', 15000)).json()) as Build & {
    /** 分发包目标系统与架构。 */
    target: string;
    /** 完整归档内容摘要。 */
    sha256: string;
  };
  if (
    release.target !== target ||
    typeof release.id !== 'string' ||
    !digest.test(release.id) ||
    !Number.isSafeInteger(release.builtAt) ||
    typeof release.sha256 !== 'string' ||
    !digest.test(release.sha256)
  )
    throw Error('更新清单无效');
  if (release.id === current.id || release.builtAt <= current.builtAt) return;
  const work = await mkdtemp(join(store, 'stage-'));
  const next = join(store, `v-${work.slice(-6)}`);
  try {
    const ext = windows ? 'zip' : 'tar.gz';
    const archive = join(work, 'update.' + ext);
    const response = await download(ext, 600000);
    const hash = createHash('sha256');
    await pipeline(
      response.body!,
      async function* (source) {
        for await (const chunk of source) {
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(archive, { flags: 'wx', mode: 0o600 }),
      { signal },
    );
    if (hash.digest('hex') !== release.sha256) throw Error('更新摘要不匹配');
    const tar = windows
      ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      : '/usr/bin/tar';
    await execute(tar, ['-xf', archive, '-C', work], { signal, windowsHide: true });
    const root = join(work, 'runtime');
    const build = buildAt(root);
    if (
      build.id !== release.id ||
      build.builtAt !== release.builtAt ||
      JSON.parse(readFileSync(join(root, 'node/release.json'), 'utf8')).target !== target ||
      !existsSync(join(root, 'dist/service-worker.js'))
    )
      throw Error('运行时包不匹配');
    await rename(root, next);
    try {
      if (windows)
        await execute(binary(next), [join(next, 'runtime-windows-bootstrap.cjs')], {
          signal,
          windowsHide: true,
        });
      await execute(binary(next), [join(next, 'dist/cli.js'), 'doctor'], {
        signal,
        windowsHide: true,
        timeout: 30000,
      });
      return next;
    } catch (error) {
      await rm(next, { recursive: true, force: true });
      throw error;
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
