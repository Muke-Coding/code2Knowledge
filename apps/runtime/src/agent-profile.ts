/** 运行时本机多CLI配置；不向平台上传模型、端点或密钥，按任务选定CLI复用设备已有登录，始终隔离插件与MCP。 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { agentVersion, discoverAgents, type DiscoveredAgent } from './agent-discovery.js';
import { privateDirectory } from './store.js';
import { windowsPrivate } from './windows-security.js';
/** 设备所有者显式选择的专用模型配置；内网归属由企业部署网络治理，不靠URL推断。 */
export interface DedicatedAgentProfile {
  /** 历史专用配置无此字段；与已有身份模式互斥。 */
  mode?: never;
  /** CLI适配标识；历史配置缺省为claude，不自动选择其他CLI。 */
  provider?: 'claude' | 'codex' | 'opencode';
  /** 本机选定CLI可执行文件绝对路径，不接受shell命令。 */
  executable: string;
  /** 可选本机MarkItDown可执行文件绝对路径；资料需要转换却未配置时失败，不动态下载安装。 */
  converter?: string;
  /** 允许的CLI精确版本，执行前核对。 */
  version: string;
  /** 企业内网所选CLI兼容基础URL，HTTPS或明确回环HTTP；禁止认证/查询/片段。 */
  endpoint: string;
  /** 企业部署的模型标识，不自动回退其他模型。 */
  model: string;
  /** 仅本机受限普通文件内API key，不是环境变量名或平台凭证。 */
  secretFile: string;
}
/** 本机已有CLI身份；兼容配置文件仅保存路径，不复制任何账号或密钥。 */
export interface ExistingAgentProfile {
  /** 固定许可模式，不能由平台下发。 */
  mode: 'EXISTING';
  /** 明确选定CLI；历史已有身份许可缺省为claude。 */
  provider?: 'claude' | 'codex' | 'opencode';
  /** OpenCode认证数据目录；仅其已有身份模式允许，缺省为本人.local/share/opencode。 */
  authDir?: string;
  /** 本机发现且版本验证过的CLI绝对路径。 */
  executable: string;
  /** 本次解析的精确版本；执行期间变化须拒绝。 */
  version: string;
  /** 仅供CLI读取本人的OAuth/Keychain身份，执行器其余阶段仍使用隔离HOME。 */
  userHome: string;
  /** 当前设备用户的CLI配置目录，不读取仓库配置。 */
  configDir: string;
  /** 可选资料转换工具，不改变来源许可。 */
  converter?: string;
}
/** 本机专用配置或自动解析的已有身份；选择固定CLI，不跨CLI回退。 */
export type AgentProfile = DedicatedAgentProfile | ExistingAgentProfile;
/**
 * 以固定描述符有界读取当前用户受限文件，不跟随最终链接；仅本机调用，不回显异常内容。
 * @param path 用户明确选择的绝对文件路径
 * @param limit 最大原始字节数
 * @returns 同一描述符读取的完整字节，不为空
 * @throws {Error} 非普通文件/属主权限/长度变化或超限时拒绝
 */
export function readLocalSecretFile(path: string, limit = 8192): Buffer {
  if (!isAbsolute(path)) throw new Error('配置必须为绝对文件路径');
  if (process.platform === 'win32') windowsPrivate(path);
  const descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = fstatSync(descriptor);
    if (
      !stat.isFile() ||
      (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || stat.mode & 0o077)) ||
      stat.size < 1 ||
      stat.size > limit
    )
      throw new Error('配置文件须为本人私有普通文件');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      if (!count) break;
      offset += count;
    }
    if (offset !== stat.size) throw new Error('配置读取期间变化');
    return bytes.subarray(0, offset);
  } finally {
    closeSync(descriptor);
  }
}
/** @param profile 本机明确配置 @returns 当前CLI标识；旧格式保持Claude，不根据安装情况回退 */
export function agentProvider(profile: AgentProfile): 'claude' | 'codex' | 'opencode' {
  return profile.provider ?? 'claude';
}
/** @param provider 固定适配器 @param version 数字版本 @returns 符合已验证CLI协议的版本 @throws {Error} 格式、主版本或最低版本不兼容 */
function requireAgentVersion(provider: string, version: unknown): void {
  if (typeof version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version))
    throw new Error('CLI版本格式错误');
  const parts = version.split('.').map(Number);
  const [major, minor, patch] = parts as [number, number, number];
  if (
    provider === 'claude' &&
    (major < 2 || (major === 2 && (minor < 1 || (minor === 1 && patch < 248))))
  )
    throw new Error('Claude至少需要2.1.248');
  if (provider === 'codex' && (major !== 0 || minor < 162 || (minor === 162 && patch < 1)))
    throw new Error('Codex需要0.162.1以上的0.x协议');
  if (provider === 'opencode' && (major !== 1 || minor < 18 || (minor === 18 && patch < 31)))
    throw new Error('OpenCode需要1.18.31以上的1.x协议');
}
/** @param value 不可信本地JSON，不含密钥正文 @returns 严格有效的明确CLI配置 @throws {Error} 字段、版本、路径、URL或模式不合法；不静默回退 */
export function validateAgentProfile(value: unknown): AgentProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('配置格式错误');
  const data = value as Record<string, unknown>;
  const provider = data.provider ?? 'claude';
  if (!['claude', 'codex', 'opencode'].includes(String(provider))) throw new Error('不支持的CLI');
  requireAgentVersion(String(provider), data.version);
  const optional = [
    'converter',
    'provider',
    ...(provider === 'opencode' && data.mode === 'EXISTING' ? ['authDir'] : []),
  ];
  const fields = Object.keys(data)
    .filter((key) => !optional.includes(key))
    .sort()
    .join();
  if (Object.values(data).some((item) => typeof item !== 'string'))
    throw new Error('配置字段类型错误');
  if (data.mode === 'EXISTING') {
    if (
      fields !== 'configDir,executable,mode,userHome,version' ||
      ![
        data.configDir,
        data.executable,
        data.userHome,
        ...(data.converter === undefined ? [] : [data.converter]),
        ...(data.authDir === undefined ? [] : [data.authDir]),
      ].every((item) => typeof item === 'string' && isAbsolute(item))
    )
      throw new Error('已有账号许可格式错误');
    return data as unknown as ExistingAgentProfile;
  }
  if (fields !== 'endpoint,executable,model,secretFile,version') throw new Error('配置字段错误');
  const profile = data as unknown as DedicatedAgentProfile;
  validateModelEndpoint(profile.endpoint);
  if (
    (profile.converter !== undefined && !isAbsolute(profile.converter)) ||
    !isAbsolute(profile.executable) ||
    !isAbsolute(profile.secretFile) ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/.test(profile.model) ||
    (provider === 'opencode' && !/^c2k\/[A-Za-z0-9][A-Za-z0-9_.:/-]{0,190}$/.test(profile.model))
  )
    throw new Error('配置值错误');
  return profile;
}
/** @param endpoint 已明确选择的模型URL @returns HTTPS或回环HTTP，不允许认证、查询或片段 @throws {Error} 地址不满足模型出口约束 */
export function validateModelEndpoint(endpoint: string): void {
  const url = new URL(endpoint);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['https:', 'http:'].includes(url.protocol) ||
    (url.protocol === 'http:' && !['127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw new Error('模型端点不安全');
}
/**
 * 保存设备本地模型选择，平台不参与模型配置；不读取密钥内容、不探测端点或调用模型。
 * @param home 私有运行时根
 * @param file 本人0600的JSON配置路径，必须显式选择
 * @returns 原子保存配置；不输出端点、模型或密钥路径
 * @throws {Error} 目录、配置或写入失败，旧配置保留
 */
export function configureAgent(home: string, file: string): void {
  const directory = privateDirectory(home);
  const profile = validateAgentProfile(JSON.parse(readLocalSecretFile(file).toString('utf8')));
  const temporary = join(directory, `${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify(profile), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, join(directory, 'agent.json'));
    if (existsSync(join(directory, 'agent-disabled')))
      unlinkSync(join(directory, 'agent-disabled'));
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}
/** @param home 私有运行时根 @returns 当前专用配置；不存在返回null，不回退任何全局账号 @throws {Error} 格式或权限异常时拒绝 */
export function readAgentProfile(home: string): AgentProfile | null {
  const path = join(privateDirectory(home), 'agent.json');
  if (!existsSync(path)) return null;
  const stored = JSON.parse(readLocalSecretFile(path).toString('utf8'));
  // 仅磁盘历史配置接受已发布的两种协议字段；去掉旧选择后统一ACP，不回写或换账号。
  if (stored && Object.hasOwn(stored, 'protocol')) {
    if (!['native', 'acp'].includes(stored.protocol)) throw new Error('历史协议配置不合法');
    delete stored.protocol;
  }
  return validateAgentProfile(stored);
}

/**
 * 所有者通过固定CLI命令明确启用指定CLI已有身份；只探测版本，不验证账号连通或调用模型。
 * @param home 本设备私有目录，保存兼容的本机默认配置，可用disable-agent停用任务执行
 * @param id claude、codex或opencode；缺省保留旧命令行为
 * @returns 许可原子落盘；无账号、路径或密钥输出
 * @throws {Error} 未发现可用CLI、版本不兼容或目录不合法时保留原配置
 */
export async function enableExistingAgent(home: string, id = 'claude'): Promise<void> {
  if (!['claude', 'codex'].includes(id)) throw new Error('不支持该CLI执行');
  const overlays =
    id === 'opencode'
      ? ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_CONFIG_DIR']
      : id === 'codex'
        ? ['OPENAI_BASE_URL', 'CODEX_PROFILE', 'OPENAI_API_KEY']
        : [
            'ANTHROPIC_BASE_URL',
            'ANTHROPIC_API_KEY',
            'ANTHROPIC_AUTH_TOKEN',
            'ANTHROPIC_MODEL',
            'CLAUDE_CODE_OAUTH_TOKEN',
            'CLAUDE_CODE_USE_BEDROCK',
            'CLAUDE_CODE_USE_VERTEX',
            'CLAUDE_CODE_USE_FOUNDRY',
          ];
  if (overlays.some((key) => process.env[key]))
    throw new Error('现有CLI依赖临时配置覆盖，请改用configure-agent');
  const discovered = (await discoverAgents()).find((agent) => agent.id === id);
  if (!discovered || discovered.state !== 'FOUND') throw new Error('未发现可用CLI');
  const configDir =
    id === 'codex'
      ? (process.env.CODEX_HOME ?? join(homedir(), '.codex'))
      : id === 'opencode'
        ? (process.env.OPENCODE_CONFIG_DIR ??
          join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'opencode'))
        : (process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'));
  const profile = validateAgentProfile({
    mode: 'EXISTING',
    provider: id,
    executable: discovered.executable,
    version: discovered.version,
    userHome: homedir(),
    configDir,
    ...(id === 'opencode'
      ? { authDir: join(process.env.XDG_DATA_HOME ?? join(homedir(), '.local/share'), 'opencode') }
      : {}),
  });
  const directory = privateDirectory(home);
  const temporary = join(directory, `${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify(profile), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, join(directory, 'agent.json'));
    if (existsSync(join(directory, 'agent-disabled')))
      unlinkSync(join(directory, 'agent-disabled'));
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}
/** @param home 本设备私有目录 @returns 显式暂停本设备模型执行，保留用户原账号及配置文件；活动任务在下次许可复核时终止 */
export function disableAgent(home: string): void {
  const root = privateDirectory(home);
  const marker = join(root, 'agent-disabled');
  if (existsSync(marker)) {
    readLocalSecretFile(marker);
    return;
  }
  writeFileSync(marker, 'disabled', { mode: 0o600, flag: 'wx' });
}

/** 自动发现的本机上下文；仅供隔离测试替换目录与PATH，生产缺省使用设备服务所属用户。 */
export interface AgentContext {
  /** 可执行文件搜索路径，不使用shell。 */
  path: string;
  /** 设备服务所属用户根，不由平台提供。 */
  userHome: string;
  /** 本机配置目录环境，不读取或上报任意密钥字段。 */
  environment: NodeJS.ProcessEnv;
}
/**
 * 按任务固定CLI解析本机执行配置；匹配的专用设置优先，否则直接复用该CLI已有设置与登录，不要求启用文件。
 * @param home 私有设备根；显式停用标记优先于任何配置
 * @param id 任务指定claude、codex或opencode；legacy仅沿用已有配置，缺省供本机调用选择claude
 * @param context 本机测试上下文；生产省略，不接受平台注入目录或环境
 * @returns 已校验本机配置；CLI未发现或显式停用返回null，不自动换CLI
 * @throws {Error} 配置不安全、版本不兼容或依赖未适配的动态覆盖时拒绝，不回显身份
 */
export async function resolveAgentProfile(
  home: string,
  id = 'claude',
  context?: AgentContext,
): Promise<AgentProfile | null> {
  if (!['claude', 'codex', 'legacy'].includes(id)) throw new Error('不支持该CLI执行');
  const root = privateDirectory(home);
  const marker = join(root, 'agent-disabled');
  if (existsSync(marker)) {
    readLocalSecretFile(marker);
    return null;
  }
  const configured = readAgentProfile(home);
  if (id === 'legacy')
    return configured && ['claude', 'codex'].includes(agentProvider(configured))
      ? configured
      : null; // 历史任务仅沿用既有配置，不根据当前安装改换账号或模型。
  if (configured && agentProvider(configured) === id && configured.mode !== 'EXISTING')
    return configured;
  const userHome = context?.userHome ?? homedir(),
    environment = context?.environment ?? process.env;
  const discovered = (await discoverAgents(context?.path ?? process.env.PATH ?? '', userHome)).find(
    (agent) => agent.id === id,
  );
  if (!discovered || discovered.state !== 'FOUND') return null;
  const overlays =
    id === 'opencode'
      ? ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_CONFIG_DIR']
      : id === 'codex'
        ? ['OPENAI_BASE_URL', 'CODEX_PROFILE', 'OPENAI_API_KEY']
        : [
            'ANTHROPIC_BASE_URL',
            'ANTHROPIC_API_KEY',
            'ANTHROPIC_AUTH_TOKEN',
            'ANTHROPIC_MODEL',
            'CLAUDE_CODE_OAUTH_TOKEN',
            'CLAUDE_CODE_USE_BEDROCK',
            'CLAUDE_CODE_USE_VERTEX',
            'CLAUDE_CODE_USE_FOUNDRY',
          ];
  if (overlays.some((key) => environment[key]))
    throw new Error('本机CLI临时配置尚未适配，请使用专用配置');
  const previous =
    configured?.mode === 'EXISTING' && agentProvider(configured) === id ? configured : null;
  const configDir =
    previous?.configDir ??
    (id === 'codex'
      ? (environment.CODEX_HOME ?? join(userHome, '.codex'))
      : id === 'opencode'
        ? (environment.OPENCODE_CONFIG_DIR ??
          join(environment.XDG_CONFIG_HOME ?? join(userHome, '.config'), 'opencode'))
        : (environment.CLAUDE_CONFIG_DIR ?? join(userHome, '.claude')));
  return validateAgentProfile({
    mode: 'EXISTING',
    provider: id,
    executable: discovered.executable,
    version: discovered.version,
    userHome: previous?.userHome ?? userHome,
    configDir,
    ...(configured?.converter ? { converter: configured.converter } : {}),
    ...(id === 'opencode'
      ? {
          authDir:
            previous?.authDir ??
            join(environment.XDG_DATA_HOME ?? join(userHome, '.local/share'), 'opencode'),
        }
      : {}),
  });
}

/**
 * 合并已安装CLI与本机专用配置路径，确保非PATH安装也能在平台被选择；不读取凭证或探测模型。
 * @param home 设备私有目录，不由Web指定
 * @returns 固定四项本机探测事实，路径由上报调用方删除
 */
export async function discoverExecutionAgents(home: string): Promise<DiscoveredAgent[]> {
  const agents = await discoverAgents();
  try {
    const profile = readAgentProfile(home);
    if (profile && profile.mode !== 'EXISTING') {
      const row = agents.find((entry) => entry.id === agentProvider(profile));
      if (row) {
        const directory = mkdtempSync(join(tmpdir(), 'c2k-dedicated-probe-'));
        try {
          const version = await agentVersion(profile.executable, directory);
          row.state = version === profile.version ? 'FOUND' : 'UNAVAILABLE';
          row.version = version;
          row.executable = profile.executable;
        } finally {
          rmSync(directory, { recursive: true, force: true });
        }
      }
    }
  } catch {
    /* 无效专用配置不替换安装发现；正式执行仍会拒绝，不向平台泄露错误或路径。 */
  }
  return agents;
}
