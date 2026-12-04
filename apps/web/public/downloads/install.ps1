# Windows设备安装入口；仅下载校验后的自带Node包，当前用户登录后恢复，不要求管理员或本机Node。
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Server)
$ErrorActionPreference = 'Stop'

<# .SYNOPSIS 校验平台origin，生产只允许HTTPS，本机调试允许回环HTTP；禁止身份、路径、查询和片段。
.PARAMETER Value 用户复制的平台origin，不包含配对码或任何密钥。
.OUTPUTS 规范origin字符串；失败抛出固定错误。 #>
function Get-PlatformOrigin([string]$Value) {
    $uri = $null
    if (![Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') { throw '平台地址必须是无账号、路径和查询参数的origin' }
    if ($uri.Scheme -ne 'https' -and !($uri.Scheme -eq 'http' -and $uri.Host -in @('127.0.0.1','[::1]','::1'))) { throw '平台地址须使用HTTPS；HTTP只允许本机回环地址' }
    return $uri.GetLeftPart([UriPartial]::Authority)
}

<# .SYNOPSIS 下载公共归档；禁止重定向，防止origin变化或HTTPS降级。
.PARAMETER Url 已校验origin下固定白名单URL。
.PARAMETER Destination 本次新建临时目录内文件。
.OUTPUTS 无返回；非200、超时、超大文件或网络错误拒绝继续。 #>
function Save-PublicFile([string]$Url, [string]$Destination) {
    $request = [Net.HttpWebRequest]::Create($Url)
    $request.AllowAutoRedirect = $false
    $request.Timeout = 120000
    $response = $null
    $output = $null
    $inputStream = $null
    try {
        $response = $request.GetResponse()
        if ([int]$response.StatusCode -ne 200) { throw '公共安装文件下载失败' }
        $inputStream = $response.GetResponseStream()
        $output = [IO.File]::Open($Destination, [IO.FileMode]::CreateNew)
        $buffer = New-Object byte[] 65536
        $total = 0L
        while (($count = $inputStream.Read($buffer,0,$buffer.Length)) -gt 0) {
            $total += $count
            if ($total -gt 268435456) { throw '安装归档超出256MiB预算' }
            $output.Write($buffer,0,$count)
        }
    } finally {
        if ($output) { $output.Dispose() }
        if ($inputStream) { $inputStream.Dispose() }
        if ($response) { $response.Dispose() }
    }
}

<# .SYNOPSIS 为本次新建安装目录设置本人、SYSTEM和管理员ACL；不修改用户已有目录。
.PARAMETER Directory 本次通过CreateDirectory创建的安装或临时目录。
.OUTPUTS 无返回；ACL失败立即停止，不在宽权限位置写入程序。 #>
function Set-PrivateInstallDirectory([string]$Directory) {
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = New-Object Security.AccessControl.DirectorySecurity
    $acl.SetOwner($sid)
    $acl.SetAccessRuleProtection($true,$false)
    foreach ($id in @($sid.Value,'S-1-5-18','S-1-5-32-544')) {
        $rule = New-Object Security.AccessControl.FileSystemAccessRule([Security.Principal.SecurityIdentifier]$id,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Directory -AclObject $acl
}

<# .SYNOPSIS 安全提取Windows包；拒绝ZipSlip、重复路径、软链、ADS及Windows特殊文件名。
.PARAMETER Archive 已通过SHA256的归档。
.PARAMETER Directory 本次独占私有临时目录。
.OUTPUTS 无返回；归档结构或大小不合法时停止，外层清理临时目录。 #>
function Expand-RuntimeArchive([string]$Archive, [string]$Directory) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        $seen = New-Object 'Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
        $total = 0L
        if ($zip.Entries.Count -gt 200000) { throw '安装包文件数超限' }
        foreach ($entry in $zip.Entries) {
            $name = $entry.FullName
            if (!$name.StartsWith('runtime/') -or $name -match '[\\:\x00-\x1f]' -or $name -match '(^|/)\.\.?(/|$)' -or $name -match '(^|/)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|/|$)' -or $name -match '[ .](/|$)' -or !$seen.Add($name)) { throw '安装包路径不合法' }
            if ((($entry.ExternalAttributes -shr 16) -band 61440) -eq 40960) { throw '安装包禁止软链' }
            $total += $entry.Length
            if ($total -gt 1073741824) { throw '安装包解压超过1GiB预算' }
            $destination = [IO.Path]::GetFullPath((Join-Path $Directory $name))
            if (!$destination.StartsWith($Directory + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw '安装包路径越界' }
            if ($name.EndsWith('/')) { [IO.Directory]::CreateDirectory($destination) | Out-Null }
            else {
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$destination,$false)
            }
        }
    } finally { $zip.Dispose() }
}

$temporary = $null
$installed = $false
try {
    if ($PSVersionTable.PSVersion.Major -lt 5 -or !$env:LOCALAPPDATA) { throw '需要Windows PowerShell 5.1或更高版本' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $origin = Get-PlatformOrigin $Server
    $architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
    $target = switch ($architecture.ToUpperInvariant()) { 'AMD64' { 'win-x64' } 'ARM64' { 'win-arm64' } default { throw '仅支持Windows x64和ARM64' } }
    $parent = Join-Path $env:LOCALAPPDATA 'Code2Knowledge'
    $destination = Join-Path $parent 'runtime'
    if (Test-Path -LiteralPath $destination) { throw '安装目录已存在；请先使用原目录维护或卸载，不覆盖已有运行时' }
    $temporary = Join-Path $env:LOCALAPPDATA ('c2k-install-' + [Guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($temporary) | Out-Null
    Set-PrivateInstallDirectory $temporary
    $archiveName = 'c2k-runtime-' + $target + '.zip'
    $archive = Join-Path $temporary $archiveName
    $checksum = Join-Path $temporary 'checksum.txt'
    Save-PublicFile ($origin + '/downloads/' + $archiveName) $archive
    Save-PublicFile ($origin + '/downloads/c2k-runtime-' + $target + '.sha256') $checksum
    if ((Get-Item -LiteralPath $checksum).Length -gt 256) { throw '摘要文件不合法' }
    $line = [IO.File]::ReadAllText($checksum).Trim()
    if ($line -notmatch ('^([a-f0-9]{64})  ' + [Regex]::Escape($archiveName) + '$')) { throw '摘要格式不合法' }
    $expected = $Matches[1]
    if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected) { throw '安装包SHA256校验失败' }
    Expand-RuntimeArchive $archive $temporary
    if (!(Test-Path -LiteralPath $parent)) { [IO.Directory]::CreateDirectory($parent) | Out-Null; Set-PrivateInstallDirectory $parent }
    if ((Get-Item -LiteralPath $parent -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '安装父目录禁止链接' }
    $parentAcl = Get-Acl -LiteralPath $parent
    $currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    if ($parentAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $currentSid) { throw '安装父目录须归当前用户所有' }
    foreach ($rule in $parentAcl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
        if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin @($currentSid,'S-1-5-18','S-1-5-32-544')) { throw '安装父目录权限过宽；请先由本人检查并收紧ACL' }
    }
    # 同卷Move原子发布，不覆盖已有目录；ACL继承原私有临时目录，避免程序被其他用户替换。
    [IO.Directory]::Move((Join-Path $temporary 'runtime'),$destination)
    Set-PrivateInstallDirectory $destination
    $installed = $true
    $node = Join-Path $destination 'node/node.exe'
    $env:PATH = (Join-Path $destination 'node') + ';' + $env:PATH
    & $node (Join-Path $destination 'runtime-windows-bootstrap.cjs')
    if ($LASTEXITCODE -ne 0) { throw '依赖初始化失败' }
    & $node (Join-Path $destination 'dist/cli.js') connect --server $origin
    if ($LASTEXITCODE -ne 0) { throw '配对未完成；请使用安装目录中的CLI重新connect' }
    & $node (Join-Path $destination 'dist/cli.js') service install
    if ($LASTEXITCODE -ne 0) { throw '后台任务安装失败；请使用service install重试' }
    Write-Host ('已安装：' + $destination)
    Write-Host '当前用户登录后自动恢复；平台在线状态以真实心跳为准。'
} catch {
    if ($installed) { Write-Warning '安装目录已保留，可通过其中的c2k-runtime.cmd继续配对或维护。' }
    throw
} finally {
    if ($temporary -and (Test-Path -LiteralPath $temporary)) { Remove-Item -LiteralPath $temporary -Recurse -Force }
}
