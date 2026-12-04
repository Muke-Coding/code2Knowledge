/** 用户级系统服务配置生成；仅输出无凭证的launchd/systemd定义，不执行shell，不授予root权限。 */
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
/** 系统服务的固定安装位置与内容；不含设备令牌或模型配置。 */
export interface ServicePlan {
  /** OS管理器类型；本模块只生成POSIX定义；Windows由windows-service模块管理。 */
  manager: 'launchd' | 'systemd';
  /** 由真实设备目录摘要生成，允许同一用户隔离多个设备。 */
  name: string;
  /** 用户服务配置文件绝对路径。 */
  file: string;
  /** 完整配置文本；只持久化启动路径和最小环境。 */
  content: string;
  /** 配置归属标记，用于拒绝覆盖其他服务。 */
  marker: string;
}
/** 服务配置输入；路径须已由安装器验证真实存在，测试可使用隔离目录。 */
export interface ServicePaths {
  /** 当前设备真实私有目录，绝对路径。 */
  home: string;
  /** 当前OS用户的主目录，绝对路径；不使用被设备配置覆盖的HOME。 */
  userHome: string;
  /** Node可执行文件绝对路径，服务不依赖交互式shell加载。 */
  node: string;
  /** 固定构建产物service-entry.js的绝对路径。 */
  entry: string;
  /** 当前系统，仅darwin/linux可用。 */
  platform: string;
  /** 安装时用户PATH；不继承其他环境与凭证，空值使用系统路径。 */
  path: string;
}
/** @param value 普通路径或环境文本 @returns XML安全文本，不作为shell执行 */
function xml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
/** @param value 路径或环境值，不含换行控制字符 @param executable 是否用于ExecStart；默认false，Environment和目录不展开$ @returns systemd带引号参数，转义%说明符和$环境替换，不使用shell */
function unit(value: string, executable = false): string {
  return (
    '"' +
    (executable ? value.replaceAll('$', () => '$$') : value)
      .replaceAll('\\', '\\\\')
      .replaceAll('"', '\\"')
      .replaceAll('%', '%%') +
    '"'
  );
}
/**
 * 生成当前用户系统服务定义；launchd在登录后加载，Linux依赖用户systemd及linger以实现未登录开机启动。
 * @param paths 明确的设备、用户和程序路径，不含秘密。
 * @returns 可供OS安装器使用的配置，不执行安装。
 * @throws {Error} 系统不支持、路径非绝对或包含控制字符时拒绝。
 */
export function servicePlan(paths: ServicePaths): ServicePlan {
  for (const value of [paths.home, paths.userHome, paths.node, paths.entry]) {
    // eslint-disable-next-line no-control-regex -- 服务路径必须拒绝控制字符，规则命中属于必要安全检查。
    const containsControl = /[\x00-\x1f\x7f]/.test(value);
    if (!isAbsolute(value) || containsControl)
      throw new Error('服务路径须为不含控制字符的绝对路径');
  }
  // eslint-disable-next-line no-control-regex -- PATH写入服务定义前必须拒绝控制字符。
  if (/[\x00-\x1f\x7f]/.test(paths.path)) throw new Error('服务PATH包含控制字符');
  const hash = createHash('sha256').update(paths.home).digest('hex').slice(0, 20);
  const name = `com.code2knowledge.runtime.${hash}`;
  const marker = `Code2Knowledge runtime ${hash}`;
  const searchPath = [dirname(paths.node), paths.path || '/usr/local/bin:/usr/bin:/bin'].join(':');
  if (paths.platform === 'darwin')
    return {
      manager: 'launchd',
      name,
      file: join(paths.userHome, 'Library/LaunchAgents', name + '.plist'),
      marker,
      content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- ${marker} -->
<plist version="1.0"><dict>
<key>Label</key><string>${name}</string>
<key>ProgramArguments</key><array><string>${xml(paths.node)}</string><string>${xml(paths.entry)}</string></array>
<key>WorkingDirectory</key><string>${xml(paths.home)}</string>
<key>EnvironmentVariables</key><dict><key>C2K_RUNTIME_HOME</key><string>${xml(paths.home)}</string><key>PATH</key><string>${xml(searchPath)}</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>ThrottleInterval</key><integer>15</integer>
<key>ExitTimeOut</key><integer>30</integer>
<key>StandardOutPath</key><string>/dev/null</string>
<key>StandardErrorPath</key><string>/dev/null</string>
</dict></plist>
`,
    };
  if (paths.platform === 'linux')
    return {
      manager: 'systemd',
      name,
      file: join(paths.userHome, '.config/systemd/user', name + '.service'),
      marker,
      content: `# ${marker}
[Unit]
Description=Code2Knowledge private runtime
After=network-online.target

[Service]
Type=simple
ExecStart=${unit(paths.node, true)} ${unit(paths.entry, true)}
WorkingDirectory=${unit(paths.home)}
Environment=${unit('C2K_RUNTIME_HOME=' + paths.home)}
Environment=${unit('PATH=' + searchPath)}
Restart=on-failure
RestartSec=15
RestartPreventExitStatus=78
TimeoutStopSec=30
KillMode=control-group
UMask=0077
StandardOutput=null
StandardError=null

[Install]
WantedBy=default.target
`,
    };
  throw new Error('本配置生成器仅支持macOS launchd及Linux systemd；Windows使用独立计划任务适配');
}
