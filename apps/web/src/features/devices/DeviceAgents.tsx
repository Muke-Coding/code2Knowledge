/** 本人设备CLI清单；只显示服务端安全探测事实，版本发现不冒充账号或模型连通验证。 */
import { pollTimer } from '../../shared/hooks/poll-timer';
import { agentStatus } from '../../agent-status';
import { useEffect, useState } from 'react';
import { Alert, Button, Empty, Space, Table, Tag, Typography } from 'antd';
import { RobotOutlined } from '@ant-design/icons';
import { parsePlatform, type AgentProbe, type AgentInventory } from '@c2k/contracts';
import ContextInfo from '../../shared/ui/ContextInfo';
import { deviceRuntimes, failureMessage } from '../../api';
/** 固定展示目录；Claude、Codex和OpenCode有执行适配，CodeBuddy只提供发现事实。品牌SVG来自Simple Icons（CC0），CodeBuddy使用通用图标。 */
const catalog: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  codebuddy: 'CodeBuddy',
};
/** 本人当前设备及可选的服务端扫描确认回调；回调必须保持稳定。 */
interface Props {
  /** 当前所有者设备UUID，不为空。 */
  id: string;
  /** 是否在线；离线仍展示最后一次扫描，不冒充当前事实。 */
  online: boolean;
}
/** @param props 当前本人设备 @returns 有界轮询探测结果；失败清除旧内容，卸载后不更新，无账号或路径展示 */
export default function DeviceAgents(props: Props) {
  const { id, online } = props;
  const [snapshot, setSnapshot] = useState<AgentInventory | null>(null),
    [agents, setAgents] = useState<AgentProbe[]>([]),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    const timer = pollTimer(load, 5000);
    /** @returns 串行重读安全清单；后台扫描一分钟刷新，Web每五秒确认，不并发累积请求 */
    async function load(): Promise<void> {
      try {
        const result = await deviceRuntimes(id);
        const raw: unknown = JSON.parse(result.agents);
        if (!Array.isArray(raw) || (result.scannedAt ? raw.length !== 4 : raw.length !== 0))
          throw new Error('探测清单格式错误');
        const values = raw.map((item) => parsePlatform('AgentProbe', item));
        if (new Set(values.map((item) => item.id)).size !== values.length)
          throw new Error('探测清单重复');
        if (active) {
          setSnapshot(result);
          setAgents(values);
          setError('');
        }
      } catch (reason) {
        if (active) {
          setSnapshot(null);
          setAgents([]);
          setError(failureMessage(reason));
        }
      } finally {
        if (active && online) timer.schedule();
      }
    }
    setSnapshot(null);
    setAgents([]);
    setError('');
    void load();
    return () => {
      active = false;
      timer.cancel();
    };
  }, [id, online, retry]);
  if (error)
    return (
      <Alert
        type="warning"
        message="运行时清单读取失败"
        action={
          <Button size="small" onClick={() => setRetry((value) => value + 1)}>
            重试
          </Button>
        }
      />
    );
  if (!snapshot) return <Typography.Text type="secondary">正在读取运行时…</Typography.Text>;
  if (!snapshot.scannedAt)
    return <Typography.Text type="secondary">等待设备自动扫描 CLI</Typography.Text>;
  const found = agents.filter((agent) => agent.state !== 'NOT_FOUND');
  return (
    <section className="device-agents" aria-label="发现的运行时">
      <Space>
        <Typography.Text strong>运行时</Typography.Text>
        <ContextInfo label="运行时发现说明">{`最后扫描：${new Date(snapshot.scannedAt).toLocaleString('zh-CN')}。默认使用所选 CLI 已有登录或模型设置。“已发现”仅表示已安装；“ACP 已就绪”表示已建立测试会话，未验证模型回复。`}</ContextInfo>
        {!online && <Tag>最后扫描</Tag>}
      </Space>
      {!found.length ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="未发现支持的 CLI" />
      ) : (
        <Table<AgentProbe>
          rowKey="id"
          size="small"
          dataSource={found}
          scroll={{ x: 460 }}
          pagination={false}
          columns={[
            {
              title: 'CLI',
              ellipsis: true,
              key: 'name',
              render: (_: unknown, agent: AgentProbe) => (
                <Space>
                  {agent.id === 'codebuddy' ? (
                    <RobotOutlined aria-hidden />
                  ) : (
                    <img className="agent-brand" src={`/agents/${agent.id}.svg`} alt="" />
                  )}
                  <span>{catalog[agent.id]}</span>
                </Space>
              ),
            },
            {
              title: '版本',
              dataIndex: 'version',
              width: 120,
              render: (value: string) => value || '—',
            },
            {
              title: '状态',
              key: 'state',
              render: (_: unknown, agent: AgentProbe) => (
                <Tag
                  style={{ whiteSpace: 'normal' }}
                  color={agent.state === 'UNAVAILABLE' ? 'warning' : 'default'}
                >
                  {agentStatus(agent)}
                </Tag>
              ),
            },
          ]}
        />
      )}
    </section>
  );
}
