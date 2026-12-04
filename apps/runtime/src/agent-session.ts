/** 设备Agent会话边界；任务租约、材料与上传不依赖具体协议，仅使用ACP且不做失败回退。 */
import { type GeneratedAsset } from './agent-execution.js';
import { invokeCodexAcp } from './codex-acp.js';
import { invokeClaudeAcp } from './claude-acp.js';
import type { AgentProfile } from './agent-profile.js';
import { agentProvider } from './agent-profile.js';
/** 单次模型请求输入；连接由当前任务统一管理，禁止将设备Bearer或完整运行时环境交给驱动。 */
export interface AgentSessionRequest {
  /** 本机解析的固定CLI身份，非Web配置。 */
  profile: AgentProfile;
  /** 当前批次已授权材料和任务规范。 */
  prompt: string;
  /** 独立私有工作目录，结束时由任务编排清理。 */
  directory: string;
  /** 固定业务文件封套，不能授予宿主工具权限。 */
  schema: object;
  /** 用户取消和租约失效的共同信号。 */
  signal: AbortSignal;
}
/**
 * 调用明确选定驱动；AbortSignal为统一取消入口，驱动须完成清理后才返回。
 * @param request 单次会话输入，不允许缺失身份、目录或取消信号
 * @returns 完整业务文件；不代表审核通过，不能返回取消时的部分产物
 * @throws {Error} 驱动不支持、进程/认证失败、取消或产物不合法；绝不自动重发到其他驱动
 */
export async function executeAgentSession(request: AgentSessionRequest): Promise<GeneratedAsset[]> {
  const { profile, signal } = request;
  signal.throwIfAborted();
  const provider = agentProvider(profile);
  if (!['claude', 'codex'].includes(provider)) throw new Error('该CLI尚未接入ACP');
  const files = await (provider === 'codex' ? invokeCodexAcp(request) : invokeClaudeAcp(request));
  signal.throwIfAborted();
  return files;
}
