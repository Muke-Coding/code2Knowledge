/** 设备资料目录原生选择器；只在运行时本机打开系统文件夹对话框，不把绝对路径传给平台。 */
import { spawn } from 'node:child_process';
import { realpathSync, lstatSync } from 'node:fs';
import { processBudget, terminateProcess } from './platform-process.js';

/**
 * 打开当前用户桌面的目录选择器；用户取消返回null，系统不可用或超时抛错。
 * @param signal 停止、取消或请求到期信号
 * @returns 已解析的本机真实目录；取消为null
 * @throws {Error} 平台不支持、选择器缺失、超时、取消信号或输出不合法
 */
export async function chooseDirectory(signal: AbortSignal): Promise<string | null> {
  // 自动化验收可用本机显式测试变量替换系统对话框；生产应保持未设置。
  const automated = process.env.C2K_DIRECTORY_PICKER_RESULT;
  if (automated) {
    signal.throwIfAborted();
    const root = realpathSync(automated);
    const stat = lstatSync(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('所选资料路径不是普通目录');
    return root;
  }
  const prompt = '选择 Code2Knowledge 资料目录';
  const command =
    process.platform === 'darwin'
      ? [
          'osascript',
          [
            '-e',
            `try`,
            '-e',
            `set selectedFolder to choose folder with prompt ${JSON.stringify(prompt)}`,
            '-e',
            'POSIX path of selectedFolder',
            '-e',
            'on error number -128',
            '-e',
            'return ""',
            '-e',
            'end try',
          ],
        ]
      : process.platform === 'win32'
        ? [
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-Command',
              `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); Add-Type -AssemblyName System.Windows.Forms; $dialog = New-Object System.Windows.Forms.FolderBrowserDialog; $dialog.Description = '${prompt}'; if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::WriteLine($dialog.SelectedPath) }`,
            ],
          ]
        : ['zenity', ['--file-selection', '--directory', `--title=${prompt}`]];
  signal.throwIfAborted();
  const child = spawn(command[0] as string, command[1] as string[], {
    detached: process.platform !== 'win32',
    windowsHide: true,
    env: process.env,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const release = processBudget(child, 300000, signal);
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const chunk of child.stdout) {
      bytes += chunk.length;
      if (bytes > 4096) throw new Error('目录选择输出超限');
      chunks.push(Buffer.from(chunk));
    }
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', () => reject(new Error('设备未提供图形目录选择器')));
      child.once('close', resolve);
    });
    if (code !== 0) return null;
    const selected = Buffer.concat(chunks).toString('utf8').trim();
    if (!selected || /[\r\n\0]/.test(selected)) return null;
    const root = realpathSync(selected);
    const stat = lstatSync(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('所选资料路径不是普通目录');
    return root;
  } finally {
    release();
    if (child.exitCode === null) terminateProcess(child, true);
  }
}
