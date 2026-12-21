/** Windows本机凭证ACL边界；只接受本人及SYSTEM/管理员，不以POSIX mode伪装Windows权限。 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
/** 固定Windows PowerShell绝对路径，不从用户PATH寻找同名程序。 */
export const windowsPowerShell = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);
/**
 * 对目录设置或校验受限ACL；路径经独立环境字段传递，不插入PowerShell源码；禁止重解析点。
 * @param path 本人目录或普通文件的绝对路径，不含秘密。
 * @param initialize 仅新建目录可设为true；已有文件不自动收紧掩盖风险。
 * @returns 验证通过，不输出SID、ACL或路径；POSIX调用方不应进入此函数。
 * @throws {Error} 非本人属主、重解析点、其他主体获准或PowerShell失败时拒绝。
 */
export function windowsPrivate(path: string, initialize = false): void {
  const script = `$ErrorActionPreference='Stop'
$p=$env:C2K_ACL_PATH
$i=Get-Item -LiteralPath $p -Force
if (($i.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {throw 'reparse'}
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
$a=Get-Acl -LiteralPath $p
if ($a.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid.Value) {throw 'owner'}
if ($env:C2K_ACL_INITIALIZE -eq '1') {
 $a.SetAccessRuleProtection($true,$false)
 foreach ($r in @($a.Access)) {$a.RemoveAccessRuleSpecific($r)}
 $inherit=[Security.AccessControl.InheritanceFlags]::None
 if ($i.PSIsContainer) {$inherit=[Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit'}
 foreach ($id in @($sid.Value,'S-1-5-18','S-1-5-32-544')) {
  $rule=New-Object Security.AccessControl.FileSystemAccessRule([Security.Principal.SecurityIdentifier]$id,'FullControl',$inherit,'None','Allow')
  $a.AddAccessRule($rule)
 }
 Set-Acl -LiteralPath $p -AclObject $a
 $a=Get-Acl -LiteralPath $p
}
foreach ($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
 if ($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin @($sid.Value,'S-1-5-18','S-1-5-32-544')) {throw 'permissions'}
}
Write-Output 'private-ok'`;
  try {
    const output = execFileSync(
      windowsPowerShell,
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      {
        env: { ...process.env, C2K_ACL_PATH: path, C2K_ACL_INITIALIZE: initialize ? '1' : '0' },
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
        maxBuffer: 4096,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    if (output.trim() !== 'private-ok') throw new Error('acl');
  } catch {
    throw new Error(
      'Windows设备文件须归本人所有，且仅本人、SYSTEM和管理员可访问；不允许链接或宽权限ACL',
    );
  }
}

/**
 * 校验显式绑定的普通来源归当前Windows用户；允许其他主体有读取权，不将资料误当凭证ACL。
 * @param paths 本机代码根或资料文件绝对路径，非空数组；拒绝UNC和重解析节点。
 * @returns 属主及节点校验通过，不读取文件正文，不打印路径或SID。
 * @throws {Error} 网络路径、他人属主、重解析节点或OS检查失败时拒绝。
 */
export function windowsOwned(paths: string[]): void {
  if (
    !paths.length ||
    paths.some((path) => path.startsWith('\\\\') || !/^[A-Za-z]:[\\/]/.test(path))
  )
    throw new Error('Windows来源须为本人本机路径');
  const script = `$ErrorActionPreference='Stop'
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$paths = $env:C2K_OWNER_PATHS | ConvertFrom-Json
foreach ($p in $paths) {
 $i=Get-Item -LiteralPath $p -Force
 if (($i.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0 -or (Get-Acl -LiteralPath $p).GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $sid) {throw 'owner'}
}
Write-Output 'owner-ok'`;
  for (let offset = 0; offset < paths.length; offset += 16) {
    try {
      const output = execFileSync(
        windowsPowerShell,
        [
          '-NoLogo',
          '-NoProfile',
          '-NonInteractive',
          '-EncodedCommand',
          Buffer.from(script, 'utf16le').toString('base64'),
        ],
        {
          env: {
            ...process.env,
            C2K_OWNER_PATHS: JSON.stringify(paths.slice(offset, offset + 16)),
          },
          encoding: 'utf8',
          timeout: 15000,
          windowsHide: true,
          maxBuffer: 4096,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      if (output.trim() !== 'owner-ok') throw new Error('owner');
    } catch {
      throw new Error('Windows来源须归当前用户所有，不允许网络路径或重解析节点');
    }
  }
}
