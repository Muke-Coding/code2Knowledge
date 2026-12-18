/** 隔离 CLI 版本探测进程，限制输出并清理进程树。 */
import { spawn } from 'node:child_process';
import {
  processBudget,
  terminateProcess,
  programInvocation,
  platformEnvironment,
} from './platform-process.js';
/** @param executable 已解析本机CLI路径 @param directory 临时空HOME @param path 版本命令所需PATH @returns 有界数字版本，失败为空；三秒超时且stderr不上传 */
export async function agentVersion(
  executable: string,
  directory: string,
  path = process.env.PATH ?? '',
): Promise<string> {
  let program;
  try {
    program = programInvocation(executable);
  } catch {
    return '';
  }
  return new Promise((done) => {
    const child = spawn(program.executable, [...program.prefix, '--version'], {
      cwd: directory,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        ...platformEnvironment(directory),
        PATH: path,
        HOME: directory,
        TMPDIR: directory,
        LANG: 'C.UTF-8',
        DISABLE_TELEMETRY: '1',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      },
    });
    const cleanup = processBudget(child, 3000);
    let output = '';
    let exceeded = false;
    child.stdout.on('data', (bytes) => {
      if (Buffer.byteLength(output) + bytes.length > 4096) {
        exceeded = true;
        terminateProcess(child);
      } else output += bytes.toString('utf8');
    });
    child.once('error', () => {
      cleanup();
      done('');
    });
    child.once('close', (code) => {
      cleanup();
      const match = output
        .trim()
        .match(
          /^(?:(?:Claude Code|codex-cli|opencode|CodeBuddy|codebuddy)\s+)?v?(\d{1,4}\.\d{1,4}\.\d{1,4})(?:\s+\(Claude Code\))?$/i,
        );
      done(code === 0 && !exceeded ? (match?.[1] ?? '') : '');
    });
  });
}
