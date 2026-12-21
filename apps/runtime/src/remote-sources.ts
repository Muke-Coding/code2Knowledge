/** 设备Git来源拉取；代码来源自动使用当前设备已有Git权限，在任务私有目录固定分支最新提交，完整仓库不离开设备。 */
import {
  processBudget,
  platformEnvironment,
  nullDevice,
  terminateProcess,
} from './platform-process.js';
import { existsSync, writeFileSync, renameSync, unlinkSync, realpathSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';
import { SourceFetchFailure, classifySourceFetch } from './source-fetch-failure.js';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { readPrivate, readDevice, privateDirectory } from './store.js';
import { isUuid } from './source-bindings.js';
/**
 * 管理Git独立进程组的预算和取消，避免传输子进程持有管道阻塞错误回传。
 * @param child 本次以detached启动的Git句柄，Windows由taskkill回收树
 * @param milliseconds 正数预算毫秒
 * @param signal 当前租约取消信号
 * @param timeout 超时时标记分类，不接收进程输出
 * @returns 清理计时器和监听器的函数，可重复调用
 */
function sourceProcessBudget(
  child: ChildProcess,
  milliseconds: number,
  signal: AbortSignal,
  timeout: () => void,
): () => void {
  /** @returns 同时终止Git和本次传输子进程，不操作其他设备任务 */
  function cancel(): void {
    terminateProcess(child, true);
  }
  const timer = setTimeout(() => {
    timeout();
    cancel();
  }, milliseconds);
  /** @returns 移除本次取消监听和预算，避免成功后误杀进程 */
  function cleanup(): void {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
  signal.addEventListener('abort', cancel, { once: true });
  child.once('close', cleanup);
  if (signal.aborted) cancel();
  return cleanup;
}
/** 本机远程许可；平台不得提供凭证或改变此URL。 */
export interface RemoteSourceBinding {
  /** 当前配对平台origin。 */
  server: string;
  /** 当前设备UUID。 */
  deviceId: string;
  /** 平台来源UUID。 */
  sourceId: string;
  /** 用户确认来源配置版本。 */
  revision: number;
  /** 不含身份、查询、片段的明确Git地址。 */
  url: string;
  /** 可选设备专用0600凭证文件绝对路径；内容只在本机读取。 */
  credentialFile: string;
}
/**
 * 校验平台来源地址，禁止凭证、查询、片段和本地协议。
 * @param value 平台登记的无凭证Git地址，非空且最多2048字符
 * @returns 原地址，不主动改写企业Git配置
 * @throws {Error} HTTPS、SSH、git用户SCP或回环HTTP测试地址以外的结构拒绝
 */
export function sourceLocator(value: string): string {
  const text = value.trim();
  if (!text || text !== value || text.length > 2048 || /[\r\n\0\\]/.test(text))
    throw new Error('来源Git地址不合法');
  if (/^git@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9_./-]+$/.test(text)) {
    if (
      text
        .slice(text.indexOf(':') + 1)
        .split('/')
        .some((part) => !part || part === '.' || part === '..')
    )
      throw new Error('来源Git地址不合法');
    return text;
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error('来源Git地址不合法');
  }
  const ssh = url.protocol === 'ssh:',
    https = url.protocol === 'https:',
    loopback = url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (!ssh && !https && !loopback) ||
    !url.hostname ||
    url.password ||
    url.search ||
    url.hash ||
    (url.username && !(ssh && url.username === 'git')) ||
    url.pathname.length < 2 ||
    url.pathname
      .slice(1)
      .split('/')
      .some((part) => !part || part === '.' || part === '..')
  )
    throw new Error('来源Git地址不合法');
  return text;
}
/**
 * 从设备Git credential helper读取可选HTTP凭证；只供本次任务内存和短生命周期askpass使用，不写回钥匙串。
 * @param url 已验证HTTPS或回环HTTP地址
 * @param root 本次任务私有根
 * @param signal 取消信号
 * @param environment 设备用户Git环境
 * @returns 用户名和密码；公开仓库或未配置时null
 * @throws {Error} 凭证助手失败、输出超限、取消失败或字段不符合HTTP credential格式
 */
async function deviceHttpCredential(
  url: string,
  root: string,
  signal: AbortSignal,
  environment: NodeJS.ProcessEnv,
): Promise<GitCredential | null> {
  if (url.startsWith('git@')) return null;
  const parsed = new URL(url);
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  signal.throwIfAborted();
  const env: NodeJS.ProcessEnv = {
    ...environment,
    LC_ALL: 'C',
    TMPDIR: root,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
  };
  const child = spawn('git', ['-c', 'core.askPass=', 'credential', 'fill'], {
    cwd: root,
    env,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const chunks: Buffer[] = [];
  let bytes = 0;
  let toolFailed = false;
  let overflow = false;
  let credentialTimedOut = false;
  // spawn失败、快速退出和取消均先注册监听；不能等stdout结束后才等待已经发出的close。
  const completion = new Promise<number | null>((resolve) => {
    child.once('error', () => {
      toolFailed = true;
    });
    child.stdin.on('error', () => {
      /* helper提前关闭输入时以close状态判定。 */
    });
    child.stdout.on('error', () => {
      toolFailed = true;
    });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 16384) {
        overflow = true;
        terminateProcess(child, true);
      } else chunks.push(Buffer.from(chunk));
    });
    child.once('close', resolve);
  });
  const releaseBudget = sourceProcessBudget(child, 30000, signal, () => {
    credentialTimedOut = true;
  });
  // 让 Git 按完整 URL 匹配 credential.<url> 和 useHttpPath；不能自行丢弃仓库路径。
  child.stdin.end(`url=${url}\n\n`);
  try {
    const code = await completion;
    signal.throwIfAborted();
    if (credentialTimedOut)
      throw new SourceFetchFailure('SOURCE_FETCH_TIMEOUT').withCommand('credential', code);
    if (toolFailed)
      throw new SourceFetchFailure('SOURCE_FETCH_TOOL').withCommand('credential', code);
    if (overflow) throw new SourceFetchFailure();
    if (code !== 0) return null;
    const fields: Record<string, string> = {};
    for (const line of Buffer.concat(chunks).toString('utf8').split(/\r?\n/)) {
      const index = line.indexOf('=');
      if (index > 0) fields[line.slice(0, index)] = line.slice(index + 1);
    }
    if (!fields.username && !fields.password) return null;
    if (
      !fields.username ||
      !fields.password ||
      fields.username.length > 256 ||
      fields.password.length > 8192 ||
      /[\r\n\0]/.test(fields.username + fields.password)
    )
      throw new Error('Git凭证格式不合法');
    return { username: fields.username, password: fields.password };
  } finally {
    releaseBudget();
    if (child.exitCode === null) terminateProcess(child, true);
  }
}
/** 本次授权的增量版本，检查时只指定发布基线。 */
interface SnapshotVersions {
  /** 已发布的历史代码提交。 */ base: string;
  /** 检查结果冻结的本次目标，缺省时使用实时分支。 */ target?: string;
}
/**
 * 使用当前设备已有Git权限拉取最新分支提交；凭证助手、SSH Agent和Git配置只在设备进程内生效。
 * @param sourceId 平台来源UUID，非空
 * @param locator 平台下发的无凭证Git地址，非空
 * @param branch 明确分支名，不接受revision表达式
 * @param directory 本次独占700任务根
 * @param signal 租约/取消信号
 * @param environment 可选设备Git环境，默认当前服务用户环境
 * @param versions 可选增量版本；检查时仅指定基准，正式任务还固定已检查目标，禁止分支漂移
 * @returns 任务私有的裸提交仓库，不checkout、不执行仓库脚本
 * @throws {Error} 地址、分支、设备Git权限、网络或取消失败，错误不含凭证和Git输出
 */
export async function fetchSource(
  sourceId: string,
  locator: string,
  branch: string,
  directory: string,
  signal: AbortSignal,
  environment: NodeJS.ProcessEnv = process.env,
  versions?: SnapshotVersions,
): Promise<string> {
  const repository = await resolveSnapshot(
    sourceId,
    locator,
    branch,
    directory,
    signal,
    environment,
    versions,
    false,
  );
  if (!repository) throw new SourceFetchFailure();
  return repository;
}
/** @param sourceId 本次获准仓库 @param locator 仓库地址 @param branch 授权分支 @param directory 本次私有目录 @param signal 停止信号 @param environment 当前服务用户Git环境 @param versions 已发布基准和可选冻结目标 @param check 仅检查时先读分支引用 @returns 临时版本仓库；引用未变化且仅检查时为空，无需下载代码 @throws {SourceFetchFailure} 远端认证、Git或网络失败 */
export async function resolveSnapshot(
  sourceId: string,
  locator: string,
  branch: string,
  directory: string,
  signal: AbortSignal,
  environment: NodeJS.ProcessEnv,
  versions: SnapshotVersions | undefined,
  check: boolean,
): Promise<string | null> {
  if (
    versions &&
    [versions.base, versions.target ?? versions.base].some(
      (v) => !/^([0-9a-f]{40}|[0-9a-f]{64})$/.test(v),
    )
  )
    throw new Error('增量提交不合法');
  if (!isUuid(sourceId)) throw new Error('来源标识不合法');
  const url = sourceLocator(locator);
  safeBranch(branch);
  // 来源UUID只用于授权，不重复拼入临时路径；mkdtemp保持并发隔离与私有目录权限。
  const root = await mkdtemp(join(directory, 'g-'));
  const repository = realpathSync(root);
  const scheme = url.startsWith('git@') ? 'ssh' : new URL(url).protocol.slice(0, -1);
  let credential: GitCredential | null;
  try {
    credential = await deviceHttpCredential(url, root, signal, environment);
  } catch (error) {
    if (error instanceof SourceFetchFailure) error.stage = 'CREDENTIAL';
    throw error;
  }
  const secret = join(root, 'git-credential.json'),
    helper = join(root, 'askpass.cjs'),
    launch = join(root, 'askpass');
  if (credential) {
    await writeFile(secret, JSON.stringify(credential), { mode: 0o600, flag: 'wx' });
    await writeFile(
      helper,
      `const fs=require('node:fs');const p=require('node:path');const c=JSON.parse(fs.readFileSync(p.join(__dirname,'git-credential.json'),'utf8'));process.stdout.write(/username/i.test(process.argv[2]||'')?c.username:c.password);`,
      { mode: 0o600, flag: 'wx' },
    );
    await writeFile(
      launch,
      '#!/bin/sh\nexec ' +
        shellQuote(
          process.platform === 'win32' ? process.execPath.replaceAll('\\', '/') : process.execPath,
        ) +
        ' ' +
        shellQuote(process.platform === 'win32' ? helper.replaceAll('\\', '/') : helper) +
        ' "$@"\n',
      { mode: 0o700, flag: 'wx' },
    );
  }
  const env: NodeJS.ProcessEnv = {
    ...environment,
    TMPDIR: directory,
    LC_ALL: 'C',
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_ASKPASS: credential
      ? process.platform === 'win32'
        ? launch.replaceAll('\\', '/')
        : launch
      : '/usr/bin/false',
  };
  /** @param args 固定Git参数，不含凭证 @returns 仅查询引用时返回提交和分支，其余成功返回空串；失败采集最多16KiB标准错误用于内存分类，仅抛固定错误码，不输出设备配置或远端信息 */
  async function run(args: string[]): Promise<string> {
    signal.throwIfAborted();
    const child = spawn(
      'git',
      [
        '-c',
        `core.hooksPath=${nullDevice}`,
        '-c',
        'core.fsmonitor=false',
        // 仅本次Git进程启用Windows长路径，不修改设备全局或仓库配置。
        '-c',
        'core.longpaths=true',
        '-c',
        'credential.helper=',
        '-c',
        'maintenance.auto=false',
        '-c',
        'gc.auto=0',
        '-c',
        'http.followRedirects=false',
        '-c',
        'protocol.allow=never',
        '-c',
        `protocol.${scheme}.allow=always`,
        ...args,
      ],
      {
        cwd: repository,
        env,
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['ignore', args[0] === 'ls-remote' ? 'pipe' : 'ignore', 'pipe'],
      },
    );
    let stdout = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 4096) stdout += chunk.toString('utf8').slice(0, 4096 - stdout.length);
    });
    let stderr = '';
    // 只识别有界错误，未知文本和任何凭证都不会写入日志或回传。
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 16384) stderr += chunk.toString('utf8').slice(0, 16384 - stderr.length);
    });
    let timedOut = false;
    const releaseBudget = sourceProcessBudget(child, 90000, signal, () => {
      timedOut = true;
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('error', () =>
          reject(
            new SourceFetchFailure('SOURCE_FETCH_TOOL').withCommand(
              args[0] as import('./source-fetch-failure.js').GitCommandDiagnostic['operation'],
              null,
            ),
          ),
        );
        child.once('close', (code) =>
          code === 0
            ? resolve()
            : reject(
                new SourceFetchFailure(classifySourceFetch(stderr, timedOut)).withCommand(
                  args[0] as import('./source-fetch-failure.js').GitCommandDiagnostic['operation'],
                  code,
                  stderr,
                ),
              ),
        );
      });
      return stdout;
    } catch (error) {
      if (error instanceof SourceFetchFailure) error.stage = 'TRANSFER';
      throw error;
    } finally {
      releaseBudget();
    }
  }
  try {
    if (check && versions) {
      const head = await run([
        'ls-remote',
        '--refs',
        '--exit-code',
        '--',
        url,
        `refs/heads/${branch}`,
      ]);
      if (head.trimEnd() === `${versions.base}\trefs/heads/${branch}`) return null;
    }
    await run(['init', '--quiet']);
    await run([
      'fetch',
      '--update-head-ok',
      '--quiet',
      '--depth=1',
      '--no-tags',
      '--',
      url,
      `refs/heads/${branch}:refs/heads/${branch}`,
    ]);
    if (versions) {
      /** @param sha 已校验的发布或目标提交 @returns 对象已在临时仓库，取消和Git程序故障不伪装成缺失 */
      async function present(sha: string): Promise<boolean> {
        try {
          await run(['cat-file', '-e', `${sha}^{commit}`]);
          return true;
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof SourceFetchFailure) || error.code !== 'SOURCE_FETCH_FAILED')
            throw error;
          return false;
        }
      }
      // 优先取两个快照；若服务器不公开非分支头SHA，按需加深原授权分支。
      const required = Array.from(
        new Set([versions.base, ...(versions.target ? [versions.target] : [])]),
      );
      for (const sha of required) {
        if (await present(sha)) continue;
        try {
          await run(['fetch', '--quiet', '--depth=1', '--no-tags', '--', url, sha]);
        } catch (error) {
          signal.throwIfAborted();
          if (
            !(error instanceof SourceFetchFailure) ||
            !['SOURCE_FETCH_FAILED', 'SOURCE_FETCH_BRANCH'].includes(error.code)
          )
            throw error;
        }
      }
      for (let depth = 16; existsSync(join(repository, '.git', 'shallow')); depth *= 4) {
        let ready = true;
        for (const sha of required) if (!(await present(sha))) ready = false;
        if (ready) break;
        await run([
          'fetch',
          '--quiet',
          `--depth=${depth}`,
          '--no-tags',
          '--',
          url,
          `refs/heads/${branch}`,
        ]);
      }
      if (versions.target) await run(['update-ref', `refs/heads/${branch}`, versions.target]);
    }
    return repository;
  } finally {
    for (const file of [secret, helper, launch]) {
      try {
        unlinkSync(file);
      } catch {
        /* 文件未创建或已清理。 */
      }
    }
  }
}
/** Git HTTP鉴权值，只允许在设备私有执行输入短暂保存，禁止回传和日志。 */
export interface GitCredential {
  /** 托管商要求的账号名，不接受换行。 */
  username: string;
  /** 专用token或密码，不接受换行。 */
  password: string;
}
/** @param value 用户明确Git URL @returns 规范URL，仅HTTPS或回环HTTP @throws {Error} 凭证嵌入、重定向替代地址或非HTTP协议拒绝 */
export function remoteUrl(value: string): string {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith('.git') ||
    value.length > 2048 ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))
    )
  )
    throw new Error('只支持显式HTTPS Git地址或回环HTTP测试地址');
  return url.href;
}
/** @param file 设备专用私有JSON绝对路径，空串为匿名 @returns 已校验本机凭证或null @throws {Error} 文件权限、格式或换行不合法拒绝，不输出内容 */
export function gitCredential(file: string): GitCredential | null {
  if (!file) return null;
  if (!isAbsolute(file)) throw new Error('Git凭证必须为私有绝对路径');
  const value: unknown = JSON.parse(readPrivate(file));
  if (!value || typeof value !== 'object') throw new Error('Git凭证格式不合法');
  const data = value as Record<string, unknown>;
  if (
    Object.keys(data).sort().join() !== 'password,username' ||
    typeof data.username !== 'string' ||
    typeof data.password !== 'string' ||
    !data.username ||
    !data.password ||
    data.username.length > 256 ||
    data.password.length > 8192 ||
    /[\r\n\0]/.test(data.username + data.password)
  )
    throw new Error('Git凭证格式不合法');
  return data as unknown as GitCredential;
}
/** @param home 本人配对根 @param sourceId 来源UUID @param revision 明确配置版本 @param url 明确远程URL @param credentialFile 私有JSON绝对路径，匿名空串 @returns 原子保存本机许可，不联网 @throws {Error} 输入、凭证或身份不合法 */
export function bindRemote(
  home: string,
  sourceId: string,
  revision: number,
  url: string,
  credentialFile: string,
): void {
  if (!isUuid(sourceId) || !Number.isSafeInteger(revision) || revision < 0)
    throw new Error('来源配置不合法');
  const device = readDevice(home);
  gitCredential(credentialFile);
  const directory = privateDirectory(join(home, 'remote-sources')),
    file = join(directory, `${sourceId}.json`);
  if (existsSync(file)) readPrivate(file);
  const value: RemoteSourceBinding = {
    server: device.server,
    deviceId: device.id,
    sourceId,
    revision,
    url: remoteUrl(url),
    credentialFile,
  };
  const temp = join(directory, randomUUID() + '.tmp');
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' });
  renameSync(temp, file);
}
/** @param home 当前设备根 @param sourceId 来源UUID @returns 当前配对远程许可，缺失null @throws {Error} 许可文件或当前凭证不合法 */
export function remoteBinding(home: string, sourceId: string): RemoteSourceBinding | null {
  const binding = readRemotePermit(home, sourceId);
  if (binding) gitCredential(binding.credentialFile);
  return binding;
}
/** @param home 配对设备私有根 @param sourceId 来源UUID @returns 经过当前配对身份校验的许可，缺失为null；撤销时无需打开凭证文件 @throws {Error} 许可记录或身份不合法 */
function readRemotePermit(home: string, sourceId: string): RemoteSourceBinding | null {
  if (!isUuid(sourceId)) throw new Error('来源标识不合法');
  const file = join(privateDirectory(join(home, 'remote-sources')), `${sourceId}.json`);
  if (!existsSync(file)) return null;
  const value = JSON.parse(readPrivate(file)) as RemoteSourceBinding,
    device = readDevice(home);
  if (
    Object.keys(value).sort().join() !== 'credentialFile,deviceId,revision,server,sourceId,url' ||
    value.server !== device.server ||
    value.deviceId !== device.id ||
    value.sourceId !== sourceId ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    typeof value.credentialFile !== 'string' ||
    remoteUrl(value.url) !== value.url
  )
    throw new Error('远程许可不匹配');
  return value;
}
/** @param home 当前设备根 @param sourceId 来源UUID @returns 幂等撤销远程许可，不删除远端仓库或凭证文件 @throws {Error} 身份或许可文件不合法 */
export function unbindRemote(home: string, sourceId: string): void {
  if (readRemotePermit(home, sourceId))
    unlinkSync(join(home, 'remote-sources', `${sourceId}.json`));
}
/** @param binding 当前显式远程许可 @param branch 明确分支，不接受revision表达式 @param directory 本次独占700根 @param signal 租约/取消信号 @param expectedUrl 平台来源URL，必须匹配本机许可 @returns 普通本地隔离仓库根，不checkout、不运行脚本 @throws {Error} URL不匹配、鉴权/网络/分支失败或取消，错误不含凭证和Git输出 */
export async function fetchRemote(
  binding: RemoteSourceBinding,
  branch: string,
  directory: string,
  signal: AbortSignal,
  expectedUrl: string,
): Promise<string> {
  if (binding.url !== remoteUrl(expectedUrl)) throw new Error('远程来源或许可未匹配');
  safeBranch(branch);
  const root = await mkdtemp(join(directory, 'g-'));
  const credential = gitCredential(binding.credentialFile);
  const secret = join(root, 'git-credential.json'),
    helper = join(root, 'askpass.cjs'),
    launch = join(root, 'askpass');
  // 密钥仅存在本次设备任务私有目录，argv/URL/进程环境不含密钥；整个目录在任务finally删除。
  await writeFile(secret, JSON.stringify(credential), { mode: 0o600, flag: 'wx' });
  await writeFile(
    helper,
    `const fs=require('node:fs'); const p=require('node:path'); const c=JSON.parse(fs.readFileSync(p.join(__dirname,'git-credential.json'),'utf8')); if(!c) process.exit(1); process.stdout.write(/username/i.test(process.argv[2]||'')?c.username:c.password);`,
    { mode: 0o600, flag: 'wx' },
  );
  await writeFile(
    launch,
    '#!/bin/sh\nexec ' +
      shellQuote(
        process.platform === 'win32' ? process.execPath.replaceAll('\\', '/') : process.execPath,
      ) +
      ' ' +
      shellQuote(process.platform === 'win32' ? helper.replaceAll('\\', '/') : helper) +
      ' "$@"\n',
    { mode: 0o700, flag: 'wx' },
  );
  const env = {
    ...platformEnvironment(root),
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: root,
    TMPDIR: root,
    LANG: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: nullDevice,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: process.platform === 'win32' ? launch.replaceAll('\\', '/') : launch,
    GIT_SSH_COMMAND: '/usr/bin/false',
  };
  /** @param args 固定Git命令参数，不包含密钥 @returns 退出成功，不收集stdout/stderr @throws {Error} 网络、进程或取消失败，仅固定提示 */
  async function run(args: string[]): Promise<void> {
    signal.throwIfAborted();
    const child = spawn(
      'git',
      [
        '-c',
        `core.hooksPath=${nullDevice}`,
        '-c',
        'core.fsmonitor=false',
        // 仅本次Git进程启用Windows长路径，不修改设备全局或仓库配置。
        '-c',
        'core.longpaths=true',
        '-c',
        'credential.helper=',
        '-c',
        'maintenance.auto=false',
        '-c',
        'gc.auto=0',
        '-c',
        'http.followRedirects=false',
        '-c',
        'protocol.allow=never',
        '-c',
        `protocol.${new URL(binding.url).protocol.slice(0, -1)}.allow=always`,
        ...args,
      ],
      { cwd: root, env, stdio: 'ignore' },
    );
    const releaseBudget = processBudget(child, 90000, signal);
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('error', () => reject(new Error('远程Git操作失败')));
        child.once('close', (code) =>
          code === 0 ? resolve() : reject(new Error('远程Git操作失败')),
        );
      });
    } finally {
      releaseBudget();
    }
  }
  await run(['init', '--quiet']);
  await run([
    'fetch',
    '--update-head-ok',
    '--quiet',
    '--depth=1',
    '--no-tags',
    '--',
    binding.url,
    `refs/heads/${branch}:refs/heads/${branch}`,
  ]);
  return root;
}
/**
 * @param branch 平台下发的明确分支名
 * @returns 通过Git引用安全检查的分支名
 * @throws {Error} 空白、控制字符、参数前缀或非法引用片段时拒绝
 */
function safeBranch(branch: string): string {
  if (
    !branch ||
    branch.length > 200 ||
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.endsWith('.') ||
    branch.includes('..') ||
    branch.includes('@{') ||
    // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
    /[\s\x00-\x1f~^:?*[\\]/.test(branch) ||
    branch.split('/').some((part) => !part || part.startsWith('.') || part.endsWith('.lock'))
  )
    throw new Error('分支不合法');
  return branch;
}
/** @param value 当前进程确定的绝对路径 @returns POSIX单引号安全字面量，绝不拼入用户脚本 */
function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}
