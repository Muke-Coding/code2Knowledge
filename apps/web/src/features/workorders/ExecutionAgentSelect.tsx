/** 任务CLI选择；读取所选本人设备安全清单，不读取账号或模型设置，也不把安装发现当登录验证。 */
import { agentStatus } from '../../agent-status';
import { useEffect, useState } from 'react';
import { Select, Space } from 'antd';
import { parsePlatform, type AgentProbe } from '@c2k/contracts';
import { deviceRuntimes } from '../../api';
/** 已实现的执行适配器；CodeBuddy尚未适配，不进入可执行选项。 */
const labels: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
};
/** 表单字段契约；设备变化由父表单清空选择，不由异步响应覆盖用户输入。 */
interface Props {
  /** 当前本人设备UUID；空或未提供时不请求。 */
  deviceId?: string | undefined;
  /** 首页和新建工单可在加载清单后默认选择首个可执行CLI。 */
  autoSelect?: boolean;
  /** 无交互预填表单，不将其标记为用户修改。 */
  onDefault?: (value: string) => void;
  /** 紧凑工具栏使用无边框选择器。 */
  compact?: boolean;
  /** 已保存的CLI标识；未选时为空。 */
  value?: string | undefined;
  /** 表单接收用户明确选择；不自动切换CLI。 */
  onChange?: ((value: string) => void) | undefined;
  /** 业务提交中禁止变更。 */
  disabled?: boolean | undefined;
}
/** @param props 所选设备与表单受控字段 @returns 带品牌图标的CLI选择，随设备变化加载清单，不上传身份 */
export default function ExecutionAgentSelect(props: Props) {
  const [loadedDevice, setLoadedDevice] = useState('');
  const [agents, setAgents] = useState<AgentProbe[]>([]),
    [loading, setLoading] = useState(false),
    [failed, setFailed] = useState(false);
  const { deviceId, autoSelect, onDefault, value, onChange } = props;
  useEffect(() => {
    let active = true;
    setAgents([]);
    setLoadedDevice('');
    setFailed(false);
    setLoading(Boolean(deviceId));
    if (!deviceId) return;
    deviceRuntimes(deviceId)
      .then((result) => {
        const raw: unknown = JSON.parse(result.agents);
        if (!Array.isArray(raw)) throw new Error('清单格式错误');
        const values = raw.map((row) => parsePlatform('AgentProbe', row));
        if (new Set(values.map((row) => row.id)).size !== values.length)
          throw new Error('清单重复');
        if (active) {
          setAgents(values.filter((row) => labels[row.id] && row.state !== 'NOT_FOUND'));
          setLoadedDevice(deviceId!);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [deviceId]);
  useEffect(() => {
    const available = agents.find((agent) => agent.state === 'FOUND');
    if (autoSelect && loadedDevice === deviceId && !value && !loading && available)
      (onDefault ?? onChange)?.(available.id);
  }, [autoSelect, onDefault, deviceId, value, onChange, agents, loading, loadedDevice]);
  return (
    <Space.Compact block>
      <Select
        aria-label="执行 CLI"
        variant={props.compact ? 'borderless' : 'outlined'}
        style={{ width: '100%' }}
        value={props.value ?? null}
        onChange={(value) => props.onChange?.(value)}
        disabled={props.disabled || !props.deviceId || failed || loading}
        loading={loading}
        placeholder={!props.deviceId ? '先选择设备' : failed ? '清单读取失败' : '选择执行 CLI'}
        notFoundContent={loading ? '正在读取' : '未发现可执行 CLI'}
        popupMatchSelectWidth={300}
        options={agents.map((agent) => ({
          value: agent.id,
          disabled: agent.state !== 'FOUND',
          label: (
            <Space>
              <img className="agent-brand" src={`/agents/${agent.id}.svg`} alt="" />
              <span>{labels[agent.id]}</span>
              <span className="cell-secondary">
                {agent.state === 'FOUND' ? agent.version : agentStatus(agent)}
              </span>
            </Space>
          ),
        }))}
      />
    </Space.Compact>
  );
}
