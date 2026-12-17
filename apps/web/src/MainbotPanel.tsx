/** Mainbot 动态业务面板；预览平台返回的实际对象和不可变确认参数，不根据模型文本自行执行。 */
import { useState } from 'react';
import {
  Alert,
  Button,
  Collapse,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Tag,
  Tooltip,
} from 'antd';
import { CloseOutlined, ExpandOutlined, FileTextOutlined, ShrinkOutlined } from '@ant-design/icons';
import { parsePlatform, type MainbotAction, type MainbotSession } from '@c2k/contracts';
import { Link } from 'react-router-dom';
import CandidateAssets from './CandidateAssets';
import MainbotMarkdown from './MainbotMarkdown';
import { ExecutionLogReader } from './execution-log-reader';
import {
  mainbotDisplayMessages,
  mainbotFieldNames,
  mainbotObject,
  mainbotStateNames,
  mainbotTime,
  mainbotToolData,
  mainbotToolNames,
} from './mainbot-model';

/** 当前面板由用户选择，工具结果与确认单都来自已鉴权会话。 */
interface Props {
  /** 当前本人会话。 */
  session: MainbotSession;
  /** 当前选中的工具消息或确认单标识。 */
  selected: string;
  /** 关闭面板，保持会话。 */
  onClose: () => void;
  /** 抽屉是否铺满视口。 */
  expanded: boolean;
  /** 切换面板宽度，不改变当前操作。 */
  onExpand: () => void;
  /** 当前有写请求在途。 */
  busy: boolean;
  /** 会话有执行中的模型轮次，不能同时确认写入。 */
  running: boolean;
  /** 服务端逐次鉴权的人工操作。 */
  onDecision: (action: MainbotAction, decision: 'confirm' | 'reject') => Promise<void>;
  /** 调整方案通过新一轮提议生成，原确认单先拒绝，禁止原地偷偷修改参数。 */
  onRevise: (action: MainbotAction, argumentsValue: Record<string, unknown>) => Promise<void>;
  /** 当前可使用的页面路径；只控制查看链接，不替代接口鉴权。 */
  routes: string[];
}

/** @param value 原始状态 @returns 业务状态色；未知状态使用中性颜色 */
function statusColor(value: string): string {
  if (['SUCCEEDED', 'COMPLETED', 'CONFIRMED', 'ONLINE', 'PUBLISHED'].includes(value))
    return 'success';
  if (['FAILED', 'REJECTED', 'REVOKED'].includes(value)) return 'error';
  if (['RUNNING', 'BUILDING'].includes(value)) return 'processing';
  if (['PENDING', 'QUEUED'].includes(value)) return 'warning';
  return 'default';
}

/** @param value 普通字段值 @param name 固定业务字段名 @returns 安全文本或状态标签，不执行 URL 或 HTML */
function scalar(value: unknown, name = ''): React.ReactNode {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  const text = String(value);
  if (['state', 'status', 'reviewState', 'publicationState'].includes(name))
    return <Tag color={statusColor(text)}>{mainbotStateNames[text] ?? text}</Tag>;
  if (name.endsWith('At') || name === 'lastSeen') return mainbotTime(text);
  if (name === 'agentId' && ['claude', 'codex'].includes(text))
    return (
      <Space size={6}>
        <img className="agent-brand" src={`/agents/${text}.svg`} alt="" />
        {text === 'claude' ? 'Claude Code' : 'Codex'}
      </Space>
    );
  return mainbotStateNames[text] ?? text;
}

/** @param props JSON 业务对象，不含可执行组件 @returns 可递归阅读的字段与表格；未知字段不丢弃，确认时可核对全部参数 */
export function MainbotValue(props: {
  /** 当前业务结果。 */ value: unknown;
  /** 字段名，用于语义标签。 */ name?: string;
  /** 工具阅读投影不打开原始对象详情。 */ compact?: boolean;
}) {
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const { value, name = '' } = props;
  if (Array.isArray(value)) {
    if (!value.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无记录" />;
    const rows = value.map((item, index) => ({
      ...(mainbotObject(item) ?? { content: item }),
      _row: index,
    }));
    const fields = [...new Set(rows.flatMap((item) => Object.keys(item)))].filter(
      (key) => key !== '_row',
    );
    const preferred = [
      'name',
      'displayName',
      'title',
      'sourceName',
      'path',
      'scope',
      'summary',
      'description',
      'state',
      'status',
      'reviewState',
      'publicationState',
      'branch',
      'os',
      'enabled',
      'canAnalyze',
      'updatedAt',
    ];
    const columns = preferred.filter((key) => fields.includes(key));
    if (!columns.length)
      columns.push(
        ...fields
          .filter((key) => !Array.isArray(rows[0]?.[key as keyof (typeof rows)[0]]))
          .slice(0, 3),
      );
    return (
      <>
        <Table<Record<string, unknown>>
          rowKey="_row"
          size="small"
          dataSource={rows}
          pagination={rows.length > 10 ? { pageSize: 10, showSizeChanger: false } : false}
          scroll={{ x: 450 }}
          columns={[
            ...columns.slice(0, props.compact ? 6 : 4).map((key, index) => ({
              key,
              title: key === 'displayName' ? '姓名' : (mainbotFieldNames[key] ?? key),
              dataIndex: key,
              ...(index
                ? {
                    width: ['state', 'status', 'reviewState', 'publicationState'].includes(key)
                      ? 110
                      : 160,
                  }
                : {}),
              render: (item: unknown) => (
                <span className="mainbot-cell">
                  {typeof item === 'object' ? '查看详情' : scalar(item, key)}
                </span>
              ),
            })),
            ...(props.compact
              ? []
              : [
                  {
                    key: '_actions',
                    title: '操作',
                    width: 76,
                    align: 'center' as const,
                    render: (_: unknown, row: Record<string, unknown>) => (
                      <Button
                        type="link"
                        size="small"
                        onClick={() => {
                          const { _row: _index, ...content } = row;
                          setDetail(content);
                        }}
                      >
                        查看
                      </Button>
                    ),
                  },
                ]),
          ]}
        />
        <Drawer title="记录详情" open={detail !== null} onClose={() => setDetail(null)} width={560}>
          <MainbotValue value={detail} />
        </Drawer>
      </>
    );
  }
  const object = mainbotObject(value);
  if (object && !Object.keys(object).length)
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无记录" />;
  if (object)
    return (
      <Descriptions
        size="small"
        column={1}
        className="mainbot-descriptions"
        items={Object.entries(object).map(([key, item]) => ({
          key,
          label:
            (
              {
                collection: '知识库',
                index: '索引状态',
                data: '日志内容',
                stream: '输出类型',
                enabled: '启用',
                canAnalyze: '可分析',
                reviewerName: '审核人',
                submitterName: '提交人',
                decidedAt: '审核时间',
                configured: '已配置',
                ready: '就绪',
                processedEntries: '已处理',
                totalEntries: '总条目',
              } as Record<string, string>
            )[key] ??
            mainbotFieldNames[key] ??
            key,
          children:
            typeof item === 'object' && item !== null ? (
              <MainbotValue value={item} name={key} compact={props.compact === true} />
            ) : ['content', 'body', 'summary', 'description', 'scope', 'message'].includes(key) &&
              typeof item === 'string' ? (
              <MainbotMarkdown content={item} />
            ) : (
              scalar(item, key)
            ),
        }))}
      />
    );
  return typeof value === 'string' && ['content', 'body', 'message'].includes(name) ? (
    <MainbotMarkdown content={value} />
  ) : (
    <span className="mainbot-scalar">{scalar(value, name)}</span>
  );
}

/** 用户可调整的单个工单文本，仓库与执行配置由原方案保留。 */
interface WorkorderRevision {
  /** 工单名称。 */
  name: string;
  /** 分析目标。 */
  scope: string;
}

/** 编辑工单的可见字段；未编辑的仓库、分支、资料等参数原样保留，交给 Agent 重新提议与服务端重新校验。 */
interface RevisionValues {
  /** 当前每个工单的明确名称和分析目标。 */
  workorders: WorkorderRevision[];
}

/** @param props 当前不可变确认单及用户编辑结果回调 @returns 工单方案编辑弹窗，保存只产生新提议，不创建工单 */
function ReviseWorkorders(props: {
  /** 待调整确认单。 */ action: MainbotAction;
  /** 关闭编辑。 */ onClose: () => void;
  /** 请求重新提议。 */ onSave: (value: Record<string, unknown>) => Promise<void>;
}) {
  const [form] = Form.useForm<RevisionValues>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const workorders = Array.isArray(props.action.arguments.workorders)
    ? props.action.arguments.workorders.map((item) => mainbotObject(item) ?? {})
    : [];
  /** @returns 校验名称和目标后请求重新提议，失败保留输入；不直接修改原确认单或业务工单 */
  async function save(): Promise<void> {
    const values = await form.validateFields();
    setBusy(true);
    setError('');
    try {
      await props.onSave({
        ...props.action.arguments,
        workorders: workorders.map((item, index) => ({ ...item, ...values.workorders[index] })),
      });
      props.onClose();
    } catch {
      setError('修改方案未提交，请重试；已拒绝的旧方案不会执行。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title="调整工单方案"
      open
      onCancel={props.onClose}
      closable={!busy}
      maskClosable={!busy}
      keyboard={!busy}
      cancelButtonProps={{ disabled: busy }}
      confirmLoading={busy}
      okText="生成修改方案"
      onOk={() => void save().catch(() => undefined)}
      width={640}
    >
      {error && <Alert type="error" message={error} />}
      <Form form={form} layout="vertical" initialValues={{ workorders }} disabled={busy}>
        <Form.List name="workorders">
          {(fields) =>
            fields.map((field, index) => (
              <section className="mainbot-edit-workorder" key={field.key}>
                <div className="mainbot-edit-heading">工单 {index + 1}</div>
                <Form.Item
                  name={[field.name, 'name']}
                  label="名称"
                  rules={[{ required: true, whitespace: true, message: '请输入工单名称' }]}
                >
                  <Input maxLength={120} />
                </Form.Item>
                <Form.Item
                  name={[field.name, 'scope']}
                  label="分析目标"
                  rules={[{ required: true, whitespace: true, message: '请输入分析目标' }]}
                >
                  <Input.TextArea autoSize={{ minRows: 3, maxRows: 7 }} />
                </Form.Item>
              </section>
            ))
          }
        </Form.List>
      </Form>
    </Modal>
  );
}

/** 工具阅读只投影用户可理解的业务字段；确认参数不经过此过滤，避免隐藏写操作范围。 */
const businessFields = new Set([
  'name',
  'displayName',
  'title',
  'alias',
  'sourceName',
  'path',
  'files',
  'lines',
  'line',
  'content',
  'body',
  'summary',
  'description',
  'scope',
  'message',
  'error',
  'state',
  'status',
  'reviewState',
  'publicationState',
  'branch',
  'os',
  'platform',
  'agentId',
  'agents',
  'runtimes',
  'updatedAt',
  'createdAt',
  'lastSeen',
  'comment',
  'reason',
  'kind',
  'type',
  'indexState',
  'enabled',
  'canAnalyze',
  'reviewerName',
  'submitterName',
  'decidedAt',
  'configured',
  'ready',
  'processedEntries',
  'totalEntries',
  'stream',
  'data',
]);
/** @param value 平台工具原始结果 @returns 业务阅读投影，不暴露内部标识和传输分页元数据 */
function businessValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(businessValue);
  const object = mainbotObject(value);
  if (!object) return value;
  const entries: [string, unknown][] = [];
  for (const [key, item] of Object.entries(object)) {
    if (businessFields.has(key)) entries.push([key, businessValue(item)]);
    else if (
      ['items', 'system', 'collection', 'index', 'definition', 'entry', 'evidence'].includes(key)
    ) {
      const projected = businessValue(item);
      if (Array.isArray(projected)) entries.push([key, projected]);
      else if (['collection', 'index'].includes(key)) entries.push([key, projected]);
      else {
        const nested = mainbotObject(projected);
        if (nested) entries.push(...Object.entries(nested));
      }
    }
  }
  if (entries.length === 1 && entries[0]?.[0] === 'items') return entries[0][1];
  return Object.fromEntries(entries);
}

/** 工具日志只读输入；不额外请求任务接口。 */
interface ToolLogsProps {
  /** 当前工具返回的有序日志片段。 */
  items: unknown[];
}
/** @param props 当前工具返回的有序日志片段 @returns 复用正式执行阅读器，保留中文与跨片段事件，不展示Base64传输数据 */
function ToolLogs(props: ToolLogsProps) {
  const reader = new ExecutionLogReader();
  for (const item of props.items) {
    const row = mainbotObject(item);
    if (!row || typeof row.data !== 'string' || typeof row.createdAt !== 'string') continue;
    if (!['stdout', 'stderr', 'runtime'].includes(String(row.stream))) continue;
    try {
      const raw = Uint8Array.from(atob(row.data), (character) => character.charCodeAt(0));
      reader.push(row.stream as 'stdout' | 'stderr' | 'runtime', raw, row.createdAt);
    } catch {
      return <Alert type="error" message="日志内容无法解析，请在执行记录中查看" />;
    }
  }
  reader.finish();
  return (
    <Collapse
      ghost
      items={reader.snapshot().map((item) => ({
        key: item.id,
        label: item.title,
        children: (
          <MainbotMarkdown content={[item.input, item.body].filter(Boolean).join('\n\n')} />
        ),
      }))}
    />
  );
}

/** @param props 实际工具结果与当前系统固定配置 @returns 合法成果目录阅读或语义化结果，不把任意 JSON 渲染为可执行控件 */
function ToolContent(props: {
  /** 真实工具名。 */ name: string;
  /** 已持久化业务结果。 */ data: Record<string, unknown>;
  /** 可查看页面路由。 */ routes: string[];
}) {
  const { data, name } = props;
  if (name === 'get_execution_logs' && Array.isArray(data.items))
    return <ToolLogs items={data.items} />;
  if (name === 'list_artifacts') {
    const candidate = mainbotObject(data.candidate);
    if (candidate && typeof candidate.id === 'string' && mainbotObject(data.report)) {
      try {
        const report = parsePlatform('CandidateReport', data.report);
        return (
          <div className="mainbot-artifact-reader">
            <CandidateAssets id={candidate.id} report={report} />
          </div>
        );
      } catch {
        /* 未通过既有成果契约时使用只读字段展示，不能以解析失败绕过读取接口。 */
      }
    }
  }
  if (name === 'read_artifact' && typeof data.content === 'string')
    return (
      <>
        <div className="mainbot-file-heading">
          <FileTextOutlined />
          {String(data.path ?? '成果文件')}
        </div>
        <MainbotMarkdown content={data.content} />
      </>
    );
  return <MainbotValue value={businessValue(data)} compact />;
}

/** @param props 当前本人会话和明确操作回调 @returns 可关闭、可扩展的抽屉业务内容，确认始终针对服务端参数 */
export default function MainbotPanel(props: Props) {
  const [confirming, setConfirming] = useState<MainbotAction | null>(null),
    [editing, setEditing] = useState<MainbotAction | null>(null);
  const action = props.session.actions.find((item) => `action:${item.id}` === props.selected);
  const message = mainbotDisplayMessages(props.session.messages).find(
    (item) => `tool:${item.id}` === props.selected,
  );
  const data = message && mainbotToolData(message.content);
  const title =
    action?.title ??
    (message ? (mainbotToolNames[message.toolName] ?? message.toolName) : '业务面板');
  const canConfirm = action?.status === 'PENDING' && !props.running;
  return (
    <section className="mainbot-business" aria-label="业务面板">
      <header className="mainbot-panel-heading">
        <strong>{title}</strong>
        <Space size={2}>
          <Tooltip title={props.expanded ? '恢复宽度' : '展开面板'}>
            <Button
              type="text"
              icon={props.expanded ? <ShrinkOutlined /> : <ExpandOutlined />}
              aria-label={props.expanded ? '恢复宽度' : '展开面板'}
              onClick={props.onExpand}
            />
          </Tooltip>
          <Button
            type="text"
            icon={<CloseOutlined />}
            aria-label="关闭业务面板"
            onClick={props.onClose}
          />
        </Space>
      </header>
      <div className="mainbot-panel-content">
        {action ? (
          <>
            <div className="mainbot-action-state">
              <Tag color={statusColor(action.status)}>
                {mainbotStateNames[action.status] ?? action.status}
              </Tag>
              <time>{mainbotTime(action.createdAt)}</time>
            </div>
            {action.error && <Alert type="error" message={action.error} />}
            <MainbotValue value={action.arguments} />
            {action.status === 'SUCCEEDED' && (
              <>
                <div className="mainbot-section-label">执行结果</div>
                <MainbotValue value={action.result} />
                {props.routes.includes('/workorders') &&
                  action.toolName === 'create_workorders' &&
                  Array.isArray(action.result.items) && (
                    <Space direction="vertical">
                      {action.result.items.map((value) => {
                        const item = mainbotObject(value);
                        const definition = mainbotObject(item?.definition);
                        return item && typeof item.id === 'string' ? (
                          <Link
                            key={item.id}
                            to={`/workorders?workorder=${encodeURIComponent(item.id)}`}
                          >
                            查看{typeof definition?.name === 'string' ? definition.name : '工单'}
                          </Link>
                        ) : null;
                      })}
                    </Space>
                  )}
              </>
            )}
          </>
        ) : data && message ? (
          <ToolContent key={message.id} name={message.toolName} data={data} routes={props.routes} />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择一项业务内容" />
        )}
      </div>
      {action?.status === 'PENDING' && (
        <footer className="mainbot-panel-footer">
          <Space wrap>
            <Button
              disabled={props.busy || props.running}
              onClick={() => void props.onDecision(action, 'reject').catch(() => undefined)}
            >
              拒绝
            </Button>
            {action.toolName === 'create_workorders' && (
              <Button disabled={props.busy || props.running} onClick={() => setEditing(action)}>
                调整方案
              </Button>
            )}
            <Button
              type="primary"
              disabled={!canConfirm || props.busy}
              loading={props.busy}
              onClick={() => setConfirming(action)}
            >
              {props.running ? '等待本轮结束' : `确认${action.title}`}
            </Button>
          </Space>
        </footer>
      )}
      {confirming && (
        <Modal
          title={`确认${confirming.title}`}
          open
          confirmLoading={props.busy}
          closable={!props.busy}
          maskClosable={!props.busy}
          keyboard={!props.busy}
          cancelButtonProps={{ disabled: props.busy }}
          okText={`确认${confirming.title}`}
          cancelText="继续检查"
          onCancel={() => setConfirming(null)}
          onOk={() =>
            void props
              .onDecision(confirming, 'confirm')
              .then(() => setConfirming(null))
              .catch(() => undefined)
          }
          width={640}
        >
          {confirming.toolName === 'publish_knowledge' && (
            <Alert
              type="warning"
              showIcon
              message="发布后，获授权成员和 MCP 客户端可检索此版本知识。"
            />
          )}
          {confirming.toolName === 'cancel_execution' && (
            <Alert
              type="warning"
              showIcon
              message="此操作将停止所选执行；已完成的业务操作不会撤回。"
            />
          )}
          <div className="mainbot-confirm-parameters">
            <MainbotValue value={confirming.arguments} />
          </div>
        </Modal>
      )}
      {editing && (
        <ReviseWorkorders
          action={editing}
          onClose={() => setEditing(null)}
          onSave={(value) => props.onRevise(editing, value)}
        />
      )}
    </section>
  );
}
