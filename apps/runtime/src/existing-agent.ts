/** 已有Claude身份的受控环境适配；只在所有者显式许可后读取本人设置中的模型字段，禁止继承任意脚本、代理、hooks或MCP。 */
import { windowsPrivate } from './windows-security.js';
import { openSync, closeSync, fstatSync, readFileSync, constants, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ExistingAgentProfile } from './agent-profile.js';
/** 可从已授权本机Claude设置读取的固定模型字段；其他env键即使存在也不进入执行器。 */
const modelKeys = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
] as const;
/**
 * 提取已授权设置的模型连接环境，不启动apiKeyHelper或读取项目设置；OAuth由CLI自行在本机加载。
 * @param profile 已显式启用的本机身份路径
 * @returns 最小环境增量；不记录或上报，未配置设置文件时仍允许本机OAuth
 * @throws {Error} 设置不是本人的安全普通文件、JSON错误或字段超限时拒绝
 */
export function existingModelEnvironment(profile: ExistingAgentProfile): Record<string, string> {
  const file = join(profile.configDir, 'settings.json');
  const result: Record<string, string> = {
    HOME: profile.userHome,
    CLAUDE_CONFIG_DIR: profile.configDir,
    XDG_CONFIG_HOME: join(profile.userHome, '.config'),
  };
  if (process.platform === 'win32') {
    result.USERPROFILE = profile.userHome;
    result.APPDATA = join(profile.userHome, 'AppData/Roaming');
    result.LOCALAPPDATA = join(profile.userHome, 'AppData/Local');
  }
  if (!existsSync(file)) return result;
  if (process.platform === 'win32') windowsPrivate(file);
  const descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(descriptor);
    if (
      !stat.isFile() ||
      (process.platform !== 'win32' &&
        (stat.uid !== process.getuid?.() || (stat.mode & 0o022) !== 0)) ||
      stat.size > 131072
    )
      throw new Error('已有设置文件不安全');
    const bytes = readFileSync(descriptor);
    if (bytes.length > 131072) throw new Error('已有设置文件超限');
    const settings = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
    const env = settings.env;
    if (settings.apiKeyHelper) throw new Error('已有配置依赖动态凭证脚本，请改用专用配置');
    if (env !== undefined && (!env || typeof env !== 'object' || Array.isArray(env)))
      throw new Error('模型环境格式错误');
    const configured = env as Record<string, unknown> | undefined;
    if (
      [
        'CLAUDE_CODE_USE_BEDROCK',
        'CLAUDE_CODE_USE_VERTEX',
        'CLAUDE_CODE_USE_FOUNDRY',
        'AWS_BEARER_TOKEN_BEDROCK',
        'ANTHROPIC_BEDROCK_BASE_URL',
        'ANTHROPIC_VERTEX_BASE_URL',
      ].some((name) => configured?.[name] !== undefined)
    )
      throw new Error('当前未适配已有云供应商身份，请使用专用配置');
    for (const name of modelKeys) {
      const value = (env as Record<string, unknown> | undefined)?.[name];
      if (value === undefined) continue;
      // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
      if (typeof value !== 'string' || value.length > 8192 || /[\x00-\x1f]/.test(value))
        throw new Error('模型环境格式错误');
      result[name] = value;
    }
    if (result.ANTHROPIC_BASE_URL !== undefined) {
      const url = new URL(result.ANTHROPIC_BASE_URL);
      if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !['https:', 'http:'].includes(url.protocol) ||
        (url.protocol === 'http:' && !['127.0.0.1', '[::1]'].includes(url.hostname))
      )
        throw new Error('已有模型端点不安全');
    }
    if (settings.model !== undefined && result.ANTHROPIC_MODEL === undefined) {
      if (
        typeof settings.model !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/.test(settings.model)
      )
        throw new Error('模型标识不合法');
      result.ANTHROPIC_MODEL = settings.model;
    }
    return result;
  } finally {
    closeSync(descriptor);
  }
}
