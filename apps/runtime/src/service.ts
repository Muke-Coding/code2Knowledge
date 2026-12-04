/** 用户级OS服务生命周期；只管理按设备目录隔离的自身服务，不调用sudo、不复制凭证、不改其他服务。 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { status } from './daemon.js';
import { servicePlan, type ServicePlan } from './service-plan.js';
import { privateDirectory, readDevice, readPrivate } from './store.js';
import { manageWindowsService } from './windows-service.js';
/** 运行时服务明确支持的生命周期动作；不接收任意shell命令。 */
export type ServiceAction = 'install' | 'start' | 'stop' | 'status' | 'uninstall';
/** OS命令执行结果；原始异常与stderr永不向终端透传。 */
export interface CommandResult {
  /** 成功为0，失败为固定非零值。 */
  code: number;
  /** 仅供解析OS状态，不得记录或打印整段内容。 */
  text: string;
}
/** 系统交互适配；生产默认真实OS，测试以隔离目录与合成管理器替代，不通过环境变量绕过权限。 */
export interface ServiceHost {
  /** 系统标识，支持darwin、linux和win32。 */
  platform: string;
  /** 当前用户主目录绝对路径。 */
  userHome: string;
  /** 当前OS用户ID，不能是其他用户。 */
  uid: number;
  /** Node可执行文件路径。 */
  node: string;
  /** 构建后的服务入口路径。 */
  entry: string;
  /** 仅PATH进入服务环境，无凭证。 */
  path: string;
  /** 执行固定的OS管理器及参数，不启动shell。 */
  command: (binary: string, args: string[]) => CommandResult;
}
/** 本机服务事实；进程存活不代表平台在线或可执行任何来源。 */
export interface ServiceStatus {
  /** 当前服务管理器。 */
  manager: 'launchd' | 'systemd' | 'scheduled-task';
  /** OS配置文件是否存在且归属于本设备。 */
  installed: boolean;
  /** OS是否已加载/启用该服务。 */
  loaded: boolean;
  /** 本机daemon锁指向活进程；不等同心跳成功。 */
  running: boolean;
  /** login为Windows/macOS登录恢复，boot为Linux linger开机恢复，disabled为未配置自动恢复。 */
  autostart: 'login' | 'boot' | 'disabled';
}
/**
 * 固定OS工具调用；不继承stdio或交互式shell，不把OS输出含有的环境变量回显。
 * @param binary 受控系统工具的绝对路径。
 * @param args 受控参数数组，不含配对码、令牌或模型密钥。
 * @returns 有界命令结果；超时与执行失败统一非零。
 */
function command(binary: string, args: string[]): CommandResult {
  try {
    return {
      code: 0,
      text: execFileSync(binary, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 35000,
        maxBuffer: 256 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    };
  } catch {
    return { code: 1, text: '' };
  }
}
/** @returns 当前用户OS上下文，只选择固定工具和必要PATH，不返回任何凭证 */
function nativeHost(): ServiceHost {
  return {
    platform: process.platform,
    userHome: homedir(),
    uid: process.getuid?.() ?? -1,
    node: realpathSync(process.execPath),
    entry: fileURLToPath(new URL('./service-entry.js', import.meta.url)),
    path: process.env.PATH ?? '',
    command,
  };
}
/** @param result 固定OS命令结果 @param message 面向用户的固定恢复信息，不含异常正文 @returns 命令成功时继续 @throws {Error} OS执行失败则返回固定提示 */
function requireSuccess(result: CommandResult, message: string): void {
  if (result.code !== 0) throw new Error(message);
}
/** @param plan 当前设备服务 @param host 当前用户适配 @param args systemctl受控子命令参数 @returns 当前用户systemd结果，不访问系统级服务 */
function systemctl(plan: ServicePlan, host: ServiceHost, args: string[]): CommandResult {
  return host.command('/usr/bin/systemctl', ['--user', ...args, plan.name + '.service']);
}
/** @param host 当前用户上下文 @returns Linux用户是否已启用linger，以保证登出后仍存在且重启后可恢复 */
function linger(host: ServiceHost): boolean {
  const value = host.command('/usr/bin/loginctl', [
    'show-user',
    String(host.uid),
    '--property=Linger',
    '--value',
  ]);
  return value.code === 0 && value.text.trim() === 'yes';
}
/** @param plan 当前设备服务 @param host 当前用户上下文 @returns 管理器是否正在管理本服务，不以进程锁代替OS状态 */
function loaded(plan: ServicePlan, host: ServiceHost): boolean {
  return plan.manager === 'launchd'
    ? host.command('/bin/launchctl', ['print', `gui/${host.uid}/${plan.name}`]).code === 0
    : systemctl(plan, host, ['is-active', '--quiet']).code === 0;
}
/**
 * 校验自身服务定义后才能管理或删除；拒绝链接、宽权限文件及不属于本设备的配置。
 * @param plan 本设备服务定义，不含秘密。
 * @returns 文件存在且带本设备归属标记；缺失返回false。
 * @throws {Error} 文件不安全或归属不符时保守拒绝。
 */
function owned(plan: ServicePlan): boolean {
  if (!existsSync(plan.file)) {
    try {
      lstatSync(plan.file);
    } catch {
      return false;
    }
  }
  const content = readPrivate(plan.file);
  if (!content.includes(plan.marker)) throw new Error('服务配置归属不符，已拒绝覆盖或删除');
  return true;
}
/** @param plan 本设备定义 @param host 当前用户上下文 @param home 当前设备私有根，不为空 @returns 本机事实，不发送平台请求 @throws {Error} 服务定义不安全时拒绝 */
function inspect(plan: ServicePlan, host: ServiceHost, home: string): ServiceStatus {
  const installed = owned(plan);
  const managed = loaded(plan, host);
  let enabled = false;
  if (installed && plan.manager === 'launchd') {
    const value = host.command('/bin/launchctl', ['print-disabled', `gui/${host.uid}`]);
    enabled = value.code === 0 && !value.text.includes(`"${plan.name}" => true`);
  } else if (installed)
    enabled = systemctl(plan, host, ['is-enabled', '--quiet']).code === 0 && linger(host);
  return {
    manager: plan.manager,
    installed,
    loaded: managed,
    running: status(home).running,
    autostart: enabled ? (plan.manager === 'launchd' ? 'login' : 'boot') : 'disabled',
  };
}
/**
 * 检查服务管理器与自启动前提，不偷偷提升权限或宣称缺少linger时也能开机恢复。
 * @param plan 设备服务定义。
 * @param host 当前用户上下文。
 * @returns 支持安装和启动。
 * @throws {Error} 用户会话/管理器不可用或linger未启用时提示人工配置。
 */
function ready(plan: ServicePlan, host: ServiceHost): void {
  if (plan.manager === 'launchd')
    requireSuccess(
      host.command('/bin/launchctl', ['print', `gui/${host.uid}`]),
      '当前用户尚无图形登录会话；请登录macOS后安装launchd用户服务',
    );
  else {
    requireSuccess(
      host.command('/usr/bin/systemctl', ['--user', 'show', '--property=Version', '--value']),
      '用户systemd不可用；请在支持systemd的Linux用户会话执行',
    );
    if (!linger(host))
      throw new Error(
        'Linux开机恢复需要linger；请由管理员执行 loginctl enable-linger <运行时用户名> 后重试，不要使用sudo运行本CLI',
      );
  }
}
/** @param plan 本设备定义 @param host 当前用户上下文 @returns 服务已向OS加载并请求启动，不承诺平台在线 @throws {Error} OS管理操作失败时拒绝 */
function startManaged(plan: ServicePlan, host: ServiceHost): void {
  ready(plan, host);
  if (plan.manager === 'launchd') {
    requireSuccess(
      host.command('/bin/launchctl', ['enable', `gui/${host.uid}/${plan.name}`]),
      'launchd启用失败，请检查当前用户权限',
    );
    if (!loaded(plan, host))
      requireSuccess(
        host.command('/bin/launchctl', ['bootstrap', `gui/${host.uid}`, plan.file]),
        'launchd加载失败；检查Node和运行时安装路径是否仍存在',
      );
    else if (!statusFromManager(plan, host))
      requireSuccess(
        host.command('/bin/launchctl', ['kickstart', `gui/${host.uid}/${plan.name}`]),
        'launchd启动失败，请检查服务状态',
      );
  } else {
    requireSuccess(
      host.command('/usr/bin/systemctl', ['--user', 'daemon-reload']),
      'systemd重载失败',
    );
    requireSuccess(
      systemctl(plan, host, ['enable', '--now']),
      'systemd启用失败，请检查当前用户服务与安装路径',
    );
  }
}
/** @param plan launchd定义 @param host 当前用户上下文 @returns launchd是否记录运行中PID，不将注册但退出当作活进程 */
function statusFromManager(plan: ServicePlan, host: ServiceHost): boolean {
  return /\bpid = \d+/.test(
    host.command('/bin/launchctl', ['print', `gui/${host.uid}/${plan.name}`]).text,
  );
}
/**
 * 停止本设备OS托管实例，并等待原有daemon清理；不向磁盘PID直接发送信号。
 * @param plan 当前设备定义。
 * @param host 当前用户上下文。
 * @param home 当前设备私有根目录。
 * @returns 服务停止且锁进程退出；自动恢复配置仍保留。
 * @throws {Error} 管理器失败或35秒后仍运行时拒绝删除配置，允许排查后重试。
 */
async function stopManaged(plan: ServicePlan, host: ServiceHost, home: string): Promise<void> {
  if (plan.manager === 'launchd') {
    if (loaded(plan, host))
      requireSuccess(
        host.command('/bin/launchctl', ['bootout', `gui/${host.uid}/${plan.name}`]),
        'launchd停止失败，服务配置已保留',
      );
  } else requireSuccess(systemctl(plan, host, ['stop']), 'systemd停止失败，服务配置已保留');
  const end = Date.now() + 35000;
  while (status(home).running) {
    if (Date.now() > end) throw new Error('服务仍在停止中；请稍后检查status再重试');
    await new Promise((done) => setTimeout(done, 100));
  }
}
/**
 * 设备目录独占的服务操作锁；内核在CLI崩溃后自动释放，不遗留永久安装锁。
 * @param home 真实私有目录。
 * @returns 已监听的仅本机互斥句柄；调用者必须close。
 * @throws {Error} 同设备另一个服务操作或端口碰撞时拒绝，不误停其他服务。
 */
async function operationLock(home: string) {
  const port =
    20000 +
    (createHash('sha256')
      .update('service:' + home)
      .digest()
      .readUInt32BE(0) %
      40000);
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((done, reject) => {
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port, exclusive: true }, done);
  });
  return server;
}
/**
 * 安装/启动/停止/查看/卸载当前用户服务；不改配对、来源许可、模型或平台权限。
 * @param home 已配对设备私有目录，真实路径用于隔离多个设备。
 * @param action 明确生命周期动作，不允许任意命令。
 * @param host 仅供隔离测试的OS适配；省略时使用当前用户真实管理器。
 * @returns 操作后的本机服务状态，在线仍须由平台心跳确认。
 * @throws {Error} 未配对、不支持OS、权限/管理器失败、同目录并发操作或配置归属冲突时拒绝。
 */
export async function manageService(
  home: string,
  action: ServiceAction,
  host: ServiceHost = nativeHost(),
): Promise<ServiceStatus> {
  privateDirectory(home);
  const directory = realpathSync(home);
  if (host.platform === 'win32') {
    const mutex = await operationLock(directory);
    try {
      return await manageWindowsService(directory, action, host);
    } finally {
      await new Promise<void>((done) => mutex.close(() => done()));
    }
  }
  const plan = servicePlan({ ...host, home: directory });
  const mutex = await operationLock(directory);
  try {
    if (action === 'status') return inspect(plan, host, directory);
    const installed = owned(plan);
    if (action === 'install') {
      const device = readDevice(directory);
      if (Date.parse(device.expiresAt) <= Date.now())
        throw new Error('服务安装失败：设备凭证已过期，请重新配对');
      ready(plan, host);
      if (status(directory).running && !loaded(plan, host))
        throw new Error('当前目录有独立运行时；请先执行stop停止，再安装系统服务');
      if (installed && readFileSync(plan.file, 'utf8') !== plan.content)
        throw new Error('安装路径已变化；请先service uninstall再安装，配对与来源许可会保留');
      if (!installed) {
        mkdirSync(dirname(plan.file), { recursive: true, mode: 0o700 });
        const parent = lstatSync(dirname(plan.file));
        if (
          !parent.isDirectory() ||
          parent.isSymbolicLink() ||
          parent.uid !== host.uid ||
          (parent.mode & 0o022) !== 0
        )
          throw new Error('服务配置目录不可由其他用户写入，且不能是符号链接');
        // wx拒绝并发覆盖与符号链接；只写路径和PATH，不复制任何设备或模型凭证。
        writeFileSync(plan.file, plan.content, { flag: 'wx', mode: 0o600 });
      }
      try {
        startManaged(plan, host);
      } catch (reason) {
        // 新安装失败尽力回收自己的定义；停止失败时保留文件以便用户继续管理，不能伪报卸载成功。
        if (!installed) {
          try {
            await stopManaged(plan, host, directory);
            if (plan.manager === 'systemd') systemctl(plan, host, ['disable']);
            unlinkSync(plan.file);
            if (plan.manager === 'systemd')
              host.command('/usr/bin/systemctl', ['--user', 'daemon-reload']);
          } catch {
            /* 保留可管理配置，原错误仍返回。 */
          }
        }
        throw reason;
      }
    } else if (action === 'start') {
      if (!installed) throw new Error('服务尚未安装，请先执行service install');
      const device = readDevice(directory);
      if (Date.parse(device.expiresAt) <= Date.now())
        throw new Error('服务启动失败：设备凭证已过期，请重新配对');
      startManaged(plan, host);
    } else if (installed || loaded(plan, host)) {
      await stopManaged(plan, host, directory);
      if (action === 'uninstall') {
        if (plan.manager === 'systemd')
          requireSuccess(systemctl(plan, host, ['disable']), 'systemd禁用失败，配置仍保留');
        if (installed) unlinkSync(plan.file);
        if (plan.manager === 'systemd')
          requireSuccess(
            host.command('/usr/bin/systemctl', ['--user', 'daemon-reload']),
            '配置已移除，systemd重载失败，请重试daemon-reload',
          );
      }
    }
    return inspect(plan, host, directory);
  } finally {
    await new Promise<void>((done) => mutex.close(() => done()));
  }
}
