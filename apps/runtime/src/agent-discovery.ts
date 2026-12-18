/** 设备CLI发现；仅探测固定白名单命令的版本，不扫描仓库、不读取账号密钥、不执行模型请求。 */
import { accessSync, constants, realpathSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { delimiter, join, isAbsolute } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { agentVersion } from './agent-version.js';
export { agentVersion };
/** 固定CLI目录；发现不代表适配器已支持执行或账号已获许可。 */
export const agentCatalog = [
  { id: 'claude', name: 'Claude Code', command: 'claude' },
  { id: 'codex', name: 'Codex', command: 'codex' },
  { id: 'opencode', name: 'OpenCode', command: 'opencode' },
  { id: 'codebuddy', name: 'CodeBuddy', command: 'codebuddy' },
] as const;
/** 安全发现事实；路径只供本机使用，上报时必须删除。 */
export interface DiscoveredAgent {
  /** 固定CLI标识。 */
  id: string;
  /** FOUND表示版本探测成功，NOT_FOUND表示未发现，UNAVAILABLE表示探测失败。 */
  state: 'FOUND' | 'NOT_FOUND' | 'UNAVAILABLE';
  /** 仅数字版本；未成功时为空字符串，绝不返回原始输出。 */
  version: string;
  /** 本机绝对路径；未找到为空，不上传平台。 */
  executable: string;
}
/** @param command 白名单命令名 @param path PATH字符串；默认当前服务PATH @param userHome 当前用户根；默认OS用户目录 @returns 第一个可执行普通文件的真实绝对路径；未找到为空，不运行shell */
export function findAgentCommand(
  command: string,
  path = process.env.PATH ?? '',
  userHome = homedir(),
): string {
  if (!agentCatalog.some((entry) => entry.command === command)) return '';
  const roots = [
    ...path.split(delimiter).filter((root) => isAbsolute(root)),
    join(userHome, '.local/bin'),
    join(userHome, '.npm-global/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  if (process.platform === 'win32')
    roots.push(join(userHome, 'AppData/Roaming/npm'), join(userHome, '.local/bin'));
  for (const root of roots)
    for (const name of process.platform === 'win32'
      ? [command + '.exe', command + '.cmd']
      : [command]) {
      try {
        const file = realpathSync(join(root, name));
        if (!statSync(file).isFile()) continue;
        accessSync(file, constants.X_OK);
        return file;
      } catch {
        /* 单个候选不存在或不可执行时继续，不遍历磁盘。 */
      }
    }
  return '';
}
/** @param path 测试可注入PATH；生产使用当前服务PATH @param userHome 测试可注入用户根；生产使用OS用户目录 @returns 四项安全探测结果；并行有界，无模型调用或登录探测 */
export async function discoverAgents(
  path = process.env.PATH ?? '',
  userHome = homedir(),
): Promise<DiscoveredAgent[]> {
  const directory = mkdtempSync(join(tmpdir(), 'c2k-cli-probe-'));
  try {
    return await Promise.all(
      agentCatalog.map(async (entry) => {
        const executable = findAgentCommand(entry.command, path, userHome);
        if (!executable)
          return { id: entry.id, state: 'NOT_FOUND' as const, version: '', executable: '' };
        const version = await agentVersion(executable, directory, path);
        return {
          id: entry.id,
          state: version ? ('FOUND' as const) : ('UNAVAILABLE' as const),
          version,
          executable,
        };
      }),
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
