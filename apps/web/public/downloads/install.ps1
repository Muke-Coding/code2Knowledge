# Windows设备安装入口；仅下载校验后的自带Node包，当前用户登录后恢复，不要求管理员或本机Node。
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Server,[switch]$Upgrade)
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

<# .SYNOPSIS 用户按回车后读取剪贴板，或使用遮罩输入。仅通过标准输入传递通过格式检查的配对码。
.PARAMETER Directory 已安装的运行时目录。
.PARAMETER Origin 经校验的平台地址。
.OUTPUTS 成功时启动当前用户服务，失败时保留程序和设备数据。 #>
function Connect-InstalledRuntime([string]$Directory, [string]$Origin) {
    $launcher = Join-Path $Directory 'c2k-runtime.cmd'
    if (!(Test-Path -LiteralPath $launcher -PathType Leaf)) { throw '安装不完整，请备份安装目录后重新安装' }
    $deviceHome = if ($env:C2K_RUNTIME_HOME) { $env:C2K_RUNTIME_HOME } else { Join-Path $env:USERPROFILE '.code2knowledge/runtime' }
    if (Test-Path -LiteralPath (Join-Path $deviceHome 'device.json')) {
        Write-Host ('已有配对记录，未更换平台。恢复原服务请运行：& "' + $launcher + '" service install')
        return
    }
    while ($true) {
        $inputCode = Read-Host '复制平台配对码后直接按回车读取剪贴板，或在此粘贴后回车（输入已遮罩，Ctrl+C 取消）' -AsSecureString
        try {
            if ($inputCode.Length -gt 0) {
                $code = [System.Net.NetworkCredential]::new('', $inputCode).Password.Trim()
            } else {
                try { $code = ([string](Get-Clipboard -Raw -ErrorAction Stop)).Trim() }
                catch { Write-Warning '无法读取剪贴板，请直接粘贴后回车'; continue }
            }
            if (!$code) { Write-Warning '未读取到文本，请重新复制配对码'; continue }
            if ($code -cnotmatch '^[A-Za-z0-9_-]{43}$') { Write-Warning ('读取到 ' + $code.Length + ' 个字符，需 43 位字母、数字、短横线或下划线。请重新复制'); continue }
            Write-Host '已读取 43 位配对码，格式正确，正在连接平台…'
            $code | & $launcher connect --server $Origin
            if ($LASTEXITCODE -ne 0) { Write-Warning '配对未完成，按上方提示处理后重新执行安装命令，无需卸载'; exit 1 }
            break
        } finally { $code = $null; $inputCode.Dispose() }
    }
    & $launcher service install
    if ($LASTEXITCODE -ne 0) { throw ('已配对，后台任务安装失败。请执行：& "' + $launcher + '" service install') }
    Write-Host '已安装后台任务，当前用户登录后自动恢复。请在设备管理确认在线状态。'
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
    if ($Upgrade) {
        $deviceHome = if ($env:C2K_RUNTIME_HOME) { $env:C2K_RUNTIME_HOME } else { Join-Path $env:USERPROFILE '.code2knowledge/runtime' }
        if (!$origin.StartsWith('https://') -or !(Test-Path -LiteralPath (Join-Path $deviceHome 'device.json') -PathType Leaf)) { throw '升级需要 HTTPS 平台和已有配对记录' }
        $launcher = Join-Path $destination 'c2k-runtime.cmd'
        if (!(Test-Path -LiteralPath $launcher -PathType Leaf) -or ((Get-Item -LiteralPath $destination).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '请检查原安装目录' }
    } elseif (Test-Path -LiteralPath $destination) {
        Write-Host '检测到已有安装，跳过下载。'
        Write-Host ('请确认使用原安装目录：' + $destination)
        $answer = Read-Host '继续使用已有运行时配对？[y/N]'
        if ($answer -eq 'y') { Connect-InstalledRuntime $destination $origin }
        return
    }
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
    if ($Upgrade) {
        $backup = $destination + '.backup-' + [Guid]::NewGuid().ToString('N')
        & $launcher service uninstall
        if ($LASTEXITCODE -ne 0) { throw '原服务卸载失败' }
        try {
            [IO.Directory]::Move($destination,$backup)
            [IO.Directory]::Move((Join-Path $temporary 'runtime'),$destination)
            Set-PrivateInstallDirectory $destination
            & $launcher service install
            if ($LASTEXITCODE -ne 0) { throw '新版服务安装失败' }
            Write-Host ('自动更新已启用，原程序备份在 ' + $backup)
            return
        } catch {
            if (Test-Path -LiteralPath $backup) {
                if (Test-Path -LiteralPath $destination) { [IO.Directory]::Move($destination,($backup + '.failed')) }
                [IO.Directory]::Move($backup,$destination)
            }
            & $launcher service install
            throw
        }
    }
    # 同卷Move原子发布，不覆盖已有目录；ACL继承原私有临时目录，避免程序被其他用户替换。
    [IO.Directory]::Move((Join-Path $temporary 'runtime'),$destination)
    Set-PrivateInstallDirectory $destination
    $installed = $true
    Connect-InstalledRuntime $destination $origin
} catch {
    if ($installed) { Write-Warning '安装目录已保留，可通过其中的c2k-runtime.cmd继续配对或维护。' }
    throw
} finally {
    if ($temporary -and (Test-Path -LiteralPath $temporary)) { Remove-Item -LiteralPath $temporary -Recurse -Force }
}
