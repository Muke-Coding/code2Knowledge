/** 多CLI执行边界；固定参数、私有配置、stdin原料和有界结果，绝不由平台下发命令或继承任意环境。 */
import { codexAcpIdentity } from './codex-acp-identity.js';
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { validateCodexAcpConfiguration } from './codex-acp.js';
import { validateClaudeAcpConfiguration } from './claude-acp.js';
import { executeAgentSession } from './agent-session.js';
import {
  agentProvider,
  readLocalSecretFile,
  validateModelEndpoint,
  type AgentProfile,
  type ExistingAgentProfile,
} from './agent-profile.js';
import { localTool } from './analysis-materials.js';
import { windowsPrivate } from './windows-security.js';
/** 模型只能替换共享内核预先列举的业务资产，路径与证据另经固定校验。 */
export interface GeneratedAsset {
  /** 模板内相对路径，不授予文件系统写权限。 */
  path: string;
  /** UTF8 Markdown或YAML正文；不含对话包装。 */
  content: string;
}
/** @param value 配置或事件对象 @returns 非数组对象 @throws {Error} 不满足对象约定 */
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('CLI对象格式错误');
  return value as Record<string, unknown>;
}
/** @param file 明确许可的本地配置或认证文件 @returns 同描述符有界读取；不存在返回null @throws {Error} 非本人文件、组写、链接或超限；错误不回显文件内容 */
export function localSettings(file: string): string | null {
  if (!existsSync(file)) return null;
  if (process.platform === 'win32') windowsPrivate(file);
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || stat.mode & 0o022)) ||
      stat.size > 131072
    )
      throw new Error('本机CLI设置不安全');
    const bytes = readFileSync(fd);
    if (bytes.length > 131072) throw new Error('本机CLI设置超限');
    return bytes.toString('utf8');
  } finally {
    closeSync(fd);
  }
}
/** @param profile 本机明确许可 @param directory 隔离任务根 @param signal 预算或取消 @returns 精确版本匹配，绝不因升级自动换协议 @throws {Error} 版本、命令或预算不符 */
export async function verifyAgentVersion(
  profile: AgentProfile,
  directory: string,
  signal: AbortSignal,
): Promise<void> {
  const provider = agentProvider(profile);
  const output = (await localTool(profile.executable, ['--version'], directory, 256, signal))
    .toString('utf8')
    .trim();
  const expected =
    provider === 'claude'
      ? `${profile.version} (Claude Code)`
      : provider === 'codex'
        ? `codex-cli ${profile.version}`
        : profile.version;
  if (output !== expected) throw new Error('CLI版本与本机许可不一致；请重新启用');
  if (provider === 'codex') validateCodexAcpConfiguration(profile);
  else if (provider === 'claude') validateClaudeAcpConfiguration(profile);
  else throw new Error('该CLI尚未接入ACP');
}
/** @param profile 专用配置 @returns 无空白、最多4096字符的本机key @throws {Error} 凭证文件或值不合法 */
export function dedicatedKey(profile: AgentProfile): string {
  if (profile.mode === 'EXISTING') throw new Error('已有身份不能读取专用key');
  const key = readLocalSecretFile(profile.secretFile).toString('utf8').trim();
  if (!key || key.length > 4096 || /\s/.test(key)) throw new Error('专用模型凭证不合法');
  return key;
}
/** @param value 模型连接配置 @returns 没有文件/环境插值的静态JSON值 @throws {Error} 不支持动态引用；不默默改变供应商或模型 */
function staticValue(value: unknown): unknown {
  const text = JSON.stringify(value);
  // eslint-disable-next-line no-control-regex -- 安全边界必须拒绝NUL及控制字符，不能删除此匹配。
  if (text.length > 131072 || /\{(?:env|file):|\$\{|[\u0000]/.test(text))
    throw new Error('动态CLI配置未适配，请改用专用配置');
  return value;
}
/**
 * 只迁移明确选中的模型和认证，完全不迁移hooks、MCP、skills、通知、项目或shell配置。
 * @param profile 已许可Codex身份；文件认证可用，纯Keychain或动态凭证须另行配置
 * @param directory 本次CLI临时私有根
 * @returns 可序列化的静态模型配置；认证仅在本次目录保存0600并在finally删除
 * @throws {Error} 供应商配置依赖动态脚本/环境、地址或认证不合法，绝不回退OpenAI
 */
export async function codexIdentity(
  profile: ExistingAgentProfile,
  directory: string,
): Promise<Record<string, unknown>> {
  const text = localSettings(join(profile.configDir, 'config.toml'));
  const original = text === null ? {} : record(parseToml(text));
  const result: Record<string, unknown> = {};
  if (
    original.profile !== undefined ||
    (original.profiles !== undefined && Object.keys(record(original.profiles)).length)
  )
    throw new Error('Codex配置Profile尚未适配，请改用专用配置');
  for (const key of ['openai_base_url', 'chatgpt_base_url']) {
    if (original[key] !== undefined) {
      if (typeof original[key] !== 'string') throw new Error('Codex端点格式错误');
      validateModelEndpoint(original[key]);
      result[key] = original[key];
    }
  }
  if (original.model !== undefined) {
    if (
      typeof original.model !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/.test(original.model)
    )
      throw new Error('Codex模型标识错误');
    result.model = original.model;
  }
  const provider = original.model_provider ?? 'openai';
  if (typeof provider !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(provider))
    throw new Error('Codex供应商标识错误');
  if (provider !== 'openai') {
    const selected = record(record(original.model_providers)[provider]);
    const allowed = [
      'name',
      'base_url',
      'wire_api',
      'requires_openai_auth',
      'experimental_bearer_token',
      'http_headers',
      'request_max_retries',
      'stream_max_retries',
      'stream_idle_timeout_ms',
    ];
    if (
      Object.keys(selected).some((key) => !allowed.includes(key)) ||
      typeof selected.base_url !== 'string' ||
      selected.wire_api !== 'responses'
    )
      throw new Error('Codex供应商需静态Responses配置，不支持动态凭证');
    validateModelEndpoint(selected.base_url);
    staticValue(selected);
    result.model_provider = provider;
    result.model_providers = { [provider]: selected };
  } else if (original.model_providers && record(original.model_providers).openai !== undefined) {
    // 内置供应商的端点覆盖会改变材料目的地，不能丢弃它后静默使用默认账号。
    throw new Error('Codex内置供应商覆盖请改用专用配置');
  }
  if (provider !== 'openai') {
    const selected = record(record(result.model_providers)[provider]);
    if (selected.experimental_bearer_token && selected.requires_openai_auth !== true) return result;
  }
  const auth = localSettings(join(profile.configDir, 'auth.json'));
  if (auth !== null) {
    record(JSON.parse(auth));
    await writeFile(join(directory, 'auth.json'), codexAcpIdentity(auth), {
      mode: 0o600,
      flag: 'wx',
    });
  } else if (
    provider === 'openai' ||
    !record(record(result.model_providers)[provider]).experimental_bearer_token
  )
    throw new Error('未找到文件认证；Keychain或环境密钥请改用专用配置');
  return result;
}
/**
 * 生成Codex ACP无工具配置，不迁移项目、插件、hooks或MCP。
 * @param selected 已完成身份与模型出口校验的最小配置
 * @returns 新配置；不会修改输入对象，只读沙箱不等同OS容器隔离
 */
export function codexSafeConfiguration(selected: Record<string, unknown>): Record<string, unknown> {
  const features = Object.fromEntries(
    [
      'shell_tool',
      'unified_exec',
      'apply_patch_freeform',
      'view_image',
      'js_repl',
      'code_mode',
      'apps',
      'plugins',
      'hooks',
      'memories',
      'multi_agent',
      'multi_agent_v2',
      'browser_use',
      'computer_use',
      'image_generation',
      'search_tool',
      'tool_search',
      'tool_suggest',
      'shell_snapshot',
      'goals',
      'default_mode_request_user_input',
    ].map((key) => [key, false]),
  );
  return {
    ...selected,
    approval_policy: 'never',
    sandbox_mode: 'read-only',
    web_search: 'disabled',
    project_doc_max_bytes: 0,
    notify: [],
    features,
    tools: {
      experimental_request_user_input: { enabled: false },
      update_plan: { enabled: false },
    },
    mcp_servers: {},
    skills: { include_instructions: false },
    analytics: { enabled: false },
    feedback: { enabled: false },
  };
}
/**
 * 兼容现有调用入口，统一通过ACP会话驱动执行，不在失败后更换CLI或协议。
 * @param profile 本机身份；会话统一使用ACP；平台不能提供命令或模型配置
 * @param prompt 已获授权的任务材料
 * @param directory 本次私有目录
 * @param schema 固定产物契约
 * @param signal 原任务取消与租约信号
 * @returns 经过驱动封套检查的文件，仍需共享内核校验
 * @throws {Error} 配置、会话、取消或产物失败，不返回部分结果
 */
export async function invokeAgent(
  profile: AgentProfile,
  prompt: string,
  directory: string,
  schema: object,
  signal: AbortSignal,
): Promise<GeneratedAsset[]> {
  return executeAgentSession({ profile, prompt, directory, schema, signal });
}
