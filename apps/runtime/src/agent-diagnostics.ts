/** 设备本地诊断：只上传固定状态，不发送提示词或回传环境和异常。 */
import type { AgentProbe } from '@c2k/contracts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AnalysisFailure } from './analysis-failure.js';
import { discoverExecutionAgents, resolveAgentProfile } from './agent-profile.js';
import { prepareClaudeAcp } from './claude-acp.js';
import { prepareCodexAcp } from './codex-acp.js';
import { withAgentTask } from './agent-task-context.js';
import { runAcpSession } from './acp-session.js';
/** 仅允许固定阶段建议进入工单日志和对话。 */
export const diagnosticMessages = {
  ACL: 'Windows 配置权限检查失败，请核对文件所有者和访问权限',
  ENDPOINT: '模型地址不符合要求，请使用 HTTPS 或本机回环地址',
  JSON: 'CLI 设置格式错误，请检查配置文件 JSON',
  DISABLED: '设备已停用执行',
  VERSION: 'CLI 版本探测失败或与专用配置不符',
  CONFIG: '请检查 CLI 配置、目录权限和模型地址',
  AUTH: '请检查 CLI 登录或模型凭证',
  ACP: 'ACP 会话建立失败，请检查 CLI 安装与兼容性',
  BRIDGE: '设备工具桥接启动失败，请检查本机回环连接和目录权限',
  MODEL: 'ACP 会话已建立，模型调用或会话结束失败，请检查模型连接和认证',
} as const;
/** @param error 未知配置异常 @returns 只分类，不转发错误正文 */
export function configurationIssue(error: unknown) {
  if (error instanceof SyntaxError) return 'JSON';
  if (error instanceof Error && error.message.startsWith('Windows设备文件须归本人所有'))
    return 'ACL';
  if (error instanceof Error && error.message === '已有模型端点不安全') return 'ENDPOINT';
  return error instanceof AnalysisFailure && error.code === 'CLI_UNAVAILABLE' ? 'AUTH' : 'CONFIG';
}
/** @param home 本机私有目录 @param signal 服务退出时取消探测 @param cache 当前服务实例最近成功的CLI握手，命令行自检不复用 @returns 可上报的安全清单；单个CLI异常不影响其他项 */
export async function diagnoseAgents(
  home: string,
  signal: AbortSignal,
  cache = new Map<string, number>(),
): Promise<AgentProbe[]> {
  const rows = await discoverExecutionAgents(home);
  return Promise.all(
    rows.map(async ({ id, state, version, executable }): Promise<AgentProbe> => {
      if ((id !== 'claude' && id !== 'codex') || state === 'NOT_FOUND')
        return { id: id as AgentProbe['id'], state, version: state === 'FOUND' ? version : '' };
      const key = JSON.stringify([id, executable, version]);
      /** @param diagnostic 固定失败原因 @returns 不可选的CLI记录 */
      function unavailable(diagnostic: NonNullable<AgentProbe['diagnostic']>): AgentProbe {
        cache.delete(key);
        return { id: id as AgentProbe['id'], state: 'UNAVAILABLE', version: '', diagnostic };
      }
      if (state !== 'FOUND') return unavailable('VERSION');
      let handshake = false;
      try {
        if (existsSync(join(home, 'agent-disabled'))) return unavailable('DISABLED');
        const profile = await resolveAgentProfile(home, id, undefined, rows);
        if (!profile || profile.version !== version || profile.executable !== executable)
          return unavailable('VERSION');
        await withAgentTask(async () => {
          const request = { profile, directory: home, signal, prompt: '', schema: {} };
          const command = await (id === 'claude'
            ? prepareClaudeAcp(request)
            : prepareCodexAcp(request));
          if ((cache.get(key) ?? 0) > Date.now()) return;
          handshake = true;
          await runAcpSession({ ...command, probeOnly: true, onEvent: () => undefined });
        });
        if (handshake) cache.set(key, Date.now() + 300000);
        return { id, state, version, diagnostic: 'READY' };
      } catch (error) {
        return unavailable(handshake ? 'ACP' : configurationIssue(error));
      }
    }),
  );
}
