/** Windows当前用户计划任务适配；仅登录后恢复，不保存密码、不要求提权、不管理其他设备任务。 */
import { createHash } from 'node:crypto';
import { existsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { readDevice, readPrivate } from './store.js';
import { status, stop } from './daemon.js';
import { windowsPowerShell, windowsPrivate } from './windows-security.js';
import type { ServiceAction, ServiceHost, ServiceStatus } from './service.js';
/** 传给固定PowerShell源码的非秘密参数；绝不接收平台下发脚本。 */
interface TaskInput {
  /** 当前目录专属名称。 */
  name: string;
  /** 归属说明，防止覆盖同名任务。 */
  marker: string;
  /** 计划任务使用的固定系统PowerShell路径；包内Node由编码后的启动参数指定。 */
  node: string;
  /** 固定入口及配置参数字符串。 */
  arguments: string;
  /** 安装、启动、停止、删除或状态查询。 */
  action: string;
}
/**
 * 编码固定管理逻辑；任务必须匹配当前用户SID、程序、参数和归属标记，冲突时不执行任何更改。
 * @param input 本设备非秘密配置，JSON通过Base64字面量传入，不能注入脚本。
 * @returns Windows PowerShell固定参数，不使用shell拼接或命令行凭证。
 */
export function windowsTaskArguments(input: TaskInput): string[] {
  const data = Buffer.from(JSON.stringify(input)).toString('base64');
  const script = `$ErrorActionPreference='Stop'
$d=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$t=Get-ScheduledTask -TaskPath '\\' -ErrorAction Stop | Where-Object {$_.TaskName -eq $d.name}
if ($t) {
 $owner=New-Object Security.Principal.NTAccount($t.Principal.UserId)
 try {$taskSid=$owner.Translate([Security.Principal.SecurityIdentifier]).Value} catch {$taskSid=$t.Principal.UserId}
 if ($t.Description -ne $d.marker -or $taskSid -ne $sid -or @($t.Actions).Count -ne 1 -or $t.Actions[0].Execute -ne $d.node -or $t.Actions[0].Arguments -ne $d.arguments) {throw 'ownership'}
}
if ($d.action -eq 'install' -and !$t) {
 $a=New-ScheduledTaskAction -Execute $d.node -Argument $d.arguments
 $p=New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
 $g=New-ScheduledTaskTrigger -AtLogOn -User $sid
 $s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew
 Register-ScheduledTask -TaskName $d.name -TaskPath '\\' -Action $a -Principal $p -Trigger $g -Settings $s -Description $d.marker | Out-Null
 $t=Get-ScheduledTask -TaskName $d.name -TaskPath '\\'
}
if ($d.action -in @('start','install')) {
 if (!$t) {throw 'missing'}
 Enable-ScheduledTask -TaskName $d.name -TaskPath '\\' | Out-Null
 Start-ScheduledTask -TaskName $d.name -TaskPath '\\'
}
if ($d.action -eq 'disable' -and $t) {Disable-ScheduledTask -TaskName $d.name -TaskPath '\\' | Out-Null}
if ($d.action -eq 'halt' -and $t) {Stop-ScheduledTask -TaskName $d.name -TaskPath '\\'}
if ($d.action -eq 'remove' -and $t) {Unregister-ScheduledTask -TaskName $d.name -TaskPath '\\' -Confirm:$false}
$t=Get-ScheduledTask -TaskPath '\\' -ErrorAction Stop | Where-Object {$_.TaskName -eq $d.name}
if (!$t) {Write-Output 'missing'} elseif ($t.State -eq 'Disabled') {Write-Output 'disabled'} else {Write-Output 'enabled'}
`;
  return [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-EncodedCommand',
    Buffer.from(script, 'utf16le').toString('base64'),
  ];
}
/**
 * 管理当前用户登录触发任务；正常停止先禁用重启，再通过实例标记让daemon取消任务并清理，不强杀磁盘PID。
 * @param home 已验证的真实私有设备目录。
 * @param action 明确服务操作。
 * @param host 当前用户系统工具适配；测试只模拟管理器，不冒充Windows实机。
 * @returns 当前安装和自动恢复事实；running依旧以本机实例锁验证。
 * @throws {Error} 配置冲突、凭证过期、计划任务失败或停止超时；保留可恢复文件。
 */
export async function manageWindowsService(
  home: string,
  action: ServiceAction,
  host: ServiceHost,
): Promise<ServiceStatus> {
  const hash = createHash('sha256').update(home).digest('hex').slice(0, 20);
  const config = join(home, 'windows-service.json');
  const entry = join(host.entry, '..', 'windows-service-entry.js');
  for (const path of [host.node, entry, config]) {
    // eslint-disable-next-line no-control-regex -- 计划任务参数必须拒绝引号及控制字符，避免改变参数边界。
    const containsControl = /["\x00-\x1f]/.test(path);
    if (containsControl) throw new Error('Windows服务路径包含非法字符');
  }
  // Task Scheduler的Interactive任务直接运行node.exe会出现控制台；固定隐藏PowerShell等待Node退出并传递退出码。
  const launchData = Buffer.from(
    JSON.stringify({ node: host.node, arguments: `"${entry}" "${config}"` }),
  ).toString('base64');
  const launchScript = `$ErrorActionPreference='Stop'; $d=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${launchData}')) | ConvertFrom-Json; $p=Start-Process -FilePath $d.node -ArgumentList $d.arguments -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode`;
  const input: TaskInput = {
    name: `Code2Knowledge-${hash}`,
    marker: `Code2Knowledge runtime ${hash}`,
    node: windowsPowerShell,
    arguments:
      '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' +
      Buffer.from(launchScript, 'utf16le').toString('base64'),
    action: 'status',
  };
  const content = JSON.stringify({ home, node: host.node, entry: host.entry, path: host.path });
  const present = existsSync(config);
  if (present) {
    const stored = JSON.parse(readPrivate(config));
    if (
      Object.keys(stored).sort().join() !== 'entry,home,node,path' ||
      stored.home !== home ||
      stored.node !== host.node ||
      stored.entry !== host.entry ||
      typeof stored.path !== 'string' ||
      // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
      /[\x00-\x1f]/.test(stored.path)
    )
      throw new Error('服务安装路径已变化；请使用原安装目录卸载服务后重试');
  }
  /** @param operation 固定生命周期动作 @returns 受控管理状态 @throws {Error} OS拒绝或任务不属于本人本设备 */
  function task(operation: string): string {
    const result = host.command(
      windowsPowerShell,
      windowsTaskArguments({ ...input, action: operation }),
    );
    if (result.code !== 0 || !['missing', 'enabled', 'disabled'].includes(result.text.trim()))
      throw new Error('Windows计划任务操作失败；请检查当前用户权限、任务冲突和安装路径');
    return result.text.trim();
  }
  let managed = task('status');
  if (!present && managed !== 'missing')
    throw new Error('计划任务配置文件缺失；请人工检查本设备任务，已拒绝接管');
  if (action === 'install' || action === 'start') {
    if (process.platform === 'win32')
      for (const file of [
        dirname(dirname(host.node)),
        dirname(host.node),
        host.node,
        dirname(host.entry),
        host.entry,
        entry,
      ])
        windowsPrivate(file);
    const device = readDevice(home);
    if (Date.parse(device.expiresAt) <= Date.now()) throw new Error('设备凭证已过期，请重新配对');
    if (action === 'start' && !present) throw new Error('请先执行service install');
    if (status(home).running && managed === 'missing')
      throw new Error('请先停止独立运行时，再安装服务');
    if (!present) writeFileSync(config, content, { flag: 'wx', mode: 0o600 });
    const paused = join(home, 'windows-service.paused');
    if (existsSync(paused)) {
      readPrivate(paused);
      unlinkSync(paused);
    }
    managed = task(action);
  } else if (action === 'stop' || action === 'uninstall') {
    if (managed === 'missing') {
      if (action === 'uninstall' && present) unlinkSync(config);
      return {
        manager: 'scheduled-task',
        installed: false,
        loaded: false,
        running: status(home).running,
        autostart: 'disabled',
      };
    }
    const paused = join(home, 'windows-service.paused');
    if (!existsSync(paused)) writeFileSync(paused, '', { mode: 0o600, flag: 'wx' });
    else readPrivate(paused);
    task('disable');
    stop(home);
    // 给尚未写运行锁的启动进程时间观察暂停标记，避免立即halt留下刚派发的子进程。
    await new Promise((done) => setTimeout(done, 1500));
    const deadline = Date.now() + 35000;
    while (status(home).running) {
      if (Date.now() >= deadline)
        throw new Error('设备仍在清理任务；服务已禁用自动恢复，请稍后重试');
      await new Promise((done) => setTimeout(done, 200));
    }
    task('halt');
    managed = action === 'uninstall' ? task('remove') : task('status');
    if (action === 'uninstall' && present) unlinkSync(config);
  }
  return {
    manager: 'scheduled-task',
    installed: managed !== 'missing',
    loaded: managed === 'enabled',
    running: status(home).running,
    autostart: managed === 'enabled' ? 'login' : 'disabled',
  };
}
