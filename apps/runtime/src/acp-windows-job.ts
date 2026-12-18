/** Windows ACP进程边界；使用系统PowerShell建立Job Object，先绑定挂起子进程再运行，防止取消或父进程失联遗留后代。 */
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
/** ACP启动参数，不接受来自平台的脚本或任意shell片段。 */
export interface AcpProcessCommand {
  /** 已选择的固定设备程序绝对路径。 */
  executable: string;
  /** 独立参数数组，不执行shell插值。 */
  args: string[];
  /** 本次设备任务的私有工作目录。 */
  directory: string;
}
/** 启动前生成的临时边界；会话结束必须清理，目录内不保存密钥。 */
export interface AcpProcessLaunch {
  /** 直接spawn的程序；Windows为系统PowerShell，其他系统为原程序。 */
  executable: string;
  /** 直接spawn的参数数组。 */
  args: string[];
  /** @returns 清理本次生成脚本与命令描述，不删除业务材料 */
  cleanup: () => Promise<void>;
}
/** 固定Windows Job桥接源码；继承原始标准管道，不用PowerShell文本管线，所有后代随Job句柄关闭回收。 */
export const windowsAcpJobScript = String.raw`param([string]$CommandFile)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
// 设备ACP专用Job管理；不读取配置、模型密钥或用户脚本。
public static class C2kAcpJob {
  [StructLayout(LayoutKind.Sequential)] struct Startup {
    public int cb; public string reserved; public string desktop; public string title;
    public int x, y, xSize, ySize, xChars, yChars, fill, flags;
    public short show, reservedBytes; public IntPtr reservedPointer, stdin, stdout, stderr;
  }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr process, thread; public uint pid, tid; }
  [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
    public long processTime, jobTime; public uint flags; public UIntPtr min, max;
    public uint active; public UIntPtr affinity; public uint priority, scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong a, b, c, d, e, f; }
  [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits {
    public BasicLimits basic; public IoCounters io; public UIntPtr processMemory, jobMemory, peakProcess, peakJob;
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int type, ref ExtendedLimits limits, uint size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CreateProcess(string app, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string cwd, ref Startup startup, out ProcessInfo process);
  [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int type);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll")] static extern uint WaitForMultipleObjects(uint count, IntPtr[] handles, bool all, uint milliseconds);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process, out uint code);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  // Win32参数规则：引号前和末尾的反斜杠加倍，不将参数交给cmd.exe。
  static string Quote(string value) {
    var text = new StringBuilder("\""); int slashes = 0;
    foreach (char c in value) {
      if (c == '\\') { slashes++; continue; }
      text.Append('\\', c == '"' ? slashes * 2 + 1 : slashes); text.Append(c); slashes = 0;
    }
    text.Append('\\', slashes * 2); return text.Append('"').ToString();
  }
  // 先创建挂起进程并绑定Job再恢复；父设备任务退出也关闭Job，返回真实适配器退出码。
  public static int Run(string executable, string[] args, string cwd, uint parentPid) {
    IntPtr job = IntPtr.Zero, parent = IntPtr.Zero; ProcessInfo child = new ProcessInfo();
    try {
      parent = OpenProcess(0x00100000, false, parentPid);
      if (parent == IntPtr.Zero) return 1;
      job = CreateJobObject(IntPtr.Zero, null); if (job == IntPtr.Zero) return 1;
      var limits = new ExtendedLimits(); limits.basic.flags = 0x2000;
      if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits))) return 1;
      var startup = new Startup(); startup.cb = Marshal.SizeOf(startup); startup.flags = 0x100;
      startup.stdin = GetStdHandle(-10); startup.stdout = GetStdHandle(-11); startup.stderr = GetStdHandle(-12);
      foreach (IntPtr handle in new [] { startup.stdin, startup.stdout, startup.stderr })
        if (!SetHandleInformation(handle, 1, 1)) return 1;
      var command = new StringBuilder(Quote(executable));
      foreach (string arg in args) command.Append(' ').Append(Quote(arg));
      if (!CreateProcess(executable, command, IntPtr.Zero, IntPtr.Zero, true, 0x08000004, IntPtr.Zero, cwd, ref startup, out child)) return 1;
      if (!AssignProcessToJobObject(job, child.process)) { TerminateProcess(child.process, 1); return 1; }
      if (ResumeThread(child.thread) == 0xffffffff) return 1;
      uint result = WaitForMultipleObjects(2, new [] { child.process, parent }, false, 0xffffffff);
      uint code; return result == 0 && GetExitCodeProcess(child.process, out code) ? unchecked((int)code) : 1;
    } finally {
      if (job != IntPtr.Zero) CloseHandle(job);
      if (child.thread != IntPtr.Zero) CloseHandle(child.thread);
      if (child.process != IntPtr.Zero) CloseHandle(child.process);
      if (parent != IntPtr.Zero) CloseHandle(parent);
    }
  }
}
'@
$command = Get-Content -Raw -Encoding UTF8 -LiteralPath $CommandFile | ConvertFrom-Json
exit ([C2kAcpJob]::Run([string]$command.executable, [string[]]$command.args, [string]$command.directory, [uint32]$command.parentPid))
`;
/**
 * 在Windows生成固定Job启动桥；其他平台直接使用独立POSIX进程组。
 * @param command 已受信的本次固定程序与参数，不包含模型秘密
 * @param platform 真实平台；测试可模拟Windows生成契约，但不代表实机运行
 * @returns 启动描述与幂等清理回调；Windows的Job句柄只在桥接进程内持有
 * @throws {Error} 私有脚本或命令描述写入失败，禁止绕过Job继续运行
 */
export async function prepareAcpProcess(
  command: AcpProcessCommand,
  platform = process.platform,
): Promise<AcpProcessLaunch> {
  if (platform !== 'win32')
    return { executable: command.executable, args: command.args, cleanup: async () => undefined };
  const root = join(command.directory, 'acp-job-' + randomUUID());
  await mkdir(root, { mode: 0o700 });
  try {
    const script = join(root, 'job.ps1');
    const description = join(root, 'command.json');
    // Windows PowerShell 5.1 依赖 BOM 识别脚本编码，避免系统代码页误解内嵌 C#。
    await writeFile(script, '\uFEFF' + windowsAcpJobScript, { mode: 0o600, flag: 'wx' });
    await writeFile(
      description,
      JSON.stringify({
        executable: command.executable,
        args: command.args,
        directory: command.directory,
        parentPid: process.pid,
      }),
      {
        mode: 0o600,
        flag: 'wx',
      },
    );
    return {
      executable: join(
        process.env.SystemRoot ?? 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      args: [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        script,
        description,
      ],
      cleanup: async () => {
        await rm(root, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
