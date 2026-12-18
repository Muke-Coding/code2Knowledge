/** 设备列表和执行选择器共用的安全诊断说明，不展示原始异常。 */
import type { AgentProbe } from '@c2k/contracts';
/** @param agent 本人设备上报的已校验状态 @returns 可向用户显示的诊断或历史设备安装事实 */
export function agentStatus(agent: AgentProbe): string {
  if (agent.diagnostic)
    return {
      READY: 'ACP 已就绪',
      DISABLED: '设备已停用执行',
      VERSION: 'CLI 版本探测失败或与专用配置不符',
      CONFIG: '请检查 CLI 配置、目录权限和模型地址',
      AUTH: '请检查 CLI 登录或模型凭证',
      ACP: 'ACP 会话建立失败，请检查 CLI 安装与兼容性',
      ACL: 'Windows 配置权限检查失败，请核对文件所有者和访问权限',
      ENDPOINT: '模型地址不符合要求，请使用 HTTPS 或本机回环地址',
      JSON: 'CLI 设置格式错误，请检查配置文件 JSON',
    }[agent.diagnostic];
  return agent.state === 'UNAVAILABLE'
    ? '探测失败'
    : ['opencode', 'codebuddy'].includes(agent.id)
      ? '待适配'
      : '已发现';
}
