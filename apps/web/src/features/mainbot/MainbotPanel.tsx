/** Mainbot 对话操作卡片；预览平台返回的实际对象和不可变确认参数，不根据模型文本自行执行。 */
import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Collapse,
  Descriptions,
  Checkbox,
  Empty,
  Form,
  Input,
  Modal,
  Space,
  Table,
  Tag,
} from 'antd';
import { FileTextOutlined } from '@ant-design/icons';
import { parsePlatform, type MainbotAction } from '@c2k/contracts';
import { Link } from 'react-router-dom';
import CandidateAssets from '../reviews/CandidateAssets';
import MainbotMarkdown from './MainbotMarkdown';
import { ExecutionLogReader } from '../../execution-log-reader';
import {
  mainbotFieldNames,
  mainbotObject,
  mainbotStateNames,
  mainbotTime,
} from '../../mainbot-model';

import { getAnalysis } from '../../api';
/** 对话内操作卡片，只接受服务端确认单。 */
interface Props {
  /** 用户可用的后续动作。 */ permissions: string[];
  /** 本条工具回执对应的操作。 */ action: MainbotAction;
  /** 发送新的执行提议，不能直接写入。 */ onAsk: (intent: string) => void;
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
      'changedFiles',
      'checkedAt',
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
                  {item !== null && typeof item === 'object' ? '展开行查看' : scalar(item, key)}
                </span>
              ),
            })),
          ]}
          expandable={
            props.compact &&
            fields.length <= 6 &&
            fields.every((key) => columns.includes(key)) &&
            !value.some((item) =>
              Object.values(mainbotObject(item) ?? {}).some(
                (v) => v !== null && typeof v === 'object',
              ),
            )
              ? {}
              : {
                  expandedRowRender: (row) => {
                    const { _row: _index, ...content } = row;
                    return <MainbotValue value={content} />;
                  },
                }
          }
        />{' '}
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
      setError('未能提交修改，请检查当前输入和操作状态。');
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
      okText="拒绝原方案并重新提议"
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
export function ToolContent(props: {
  /** 真实工具名。 */ name: string;
  /** 已持久化业务结果。 */ data: Record<string, unknown>;
  /** 可查看页面路由。 */ routes: string[];
}) {
  const { data, name } = props;
  if (name === 'get_knowledge') {
    const content = mainbotObject(data.content);
    const body = content?.content ?? content?.body ?? data.content;
    if (typeof body === 'string') return <MainbotMarkdown content={body} />;
  }
  if (name === 'list_workorders' && Array.isArray(data.items) && data.items.length)
    return (
      <div>
        {data.items.map((item, i) => {
          const row = mainbotObject(item) ?? {};
          const definition = mainbotObject(row.definition);
          return (
            <div className="mainbot-plan-row" key={i}>
              <details>
                <summary>{String(definition?.name ?? row.name ?? '逆向工单')}</summary>
                <MainbotValue value={businessValue(row)} compact />
              </details>
              {scalar(row.state, 'state')}
              {props.routes.includes('/workorders') && typeof row.id === 'string' && (
                <Link to={'/workorders?workorder=' + encodeURIComponent(row.id)}>查看</Link>
              )}
            </div>
          );
        })}
      </div>
    );
  if (name === 'get_execution_status') return <ExecutionStatus data={data} />;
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

/** @param props 已鉴权的任务快照 @returns 仅在当前尝试活动期间追踪服务端状态 */
function ExecutionStatus(props: {
  /** 任务初始值。 */ data: Record<string, unknown>;
  /** 后续操作由用户发送意图。 */ controls?: Props;
}) {
  const { id, attemptId } = props.data;
  const [live, setLive] = useState<Record<string, unknown> | null>(null);
  const [failed, setFailed] = useState(false);
  const state = String((live ?? props.data).state);
  useEffect(() => {
    if (typeof id !== 'string' || !['RUNNING', 'QUEUED'].includes(state)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    /** @returns 同一尝试的最新状态，失权时清空快照 */
    async function refresh() {
      try {
        const task = await getAnalysis(String(id));
        if (!active) return;
        if (attemptId && task.attemptId !== attemptId) {
          setFailed(true);
          return;
        }
        setLive({ ...task });
        if (task.state === state) timer = setTimeout(() => void refresh(), 4000);
      } catch {
        if (active) setFailed(true);
      }
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, attemptId, state]);
  if (failed) return <Alert type="warning" message="无法更新本次执行，请在逆向工单中查看" />;
  const task = live ?? props.data;
  const controls = props.controls;
  const workorder = controls?.action.arguments.workorderId;
  const next = ['QUEUED', 'RUNNING'].includes(state)
    ? ['analysis.cancel', '取消执行']
    : ['FAILED', 'EXPIRED', 'CANCELLED'].includes(state)
      ? ['analysis.retry', '重试执行']
      : state === 'SUCCEEDED' && task.candidateId
        ? ['review.submit', '提交审核']
        : null;
  return (
    <div className="mainbot-execution">
      <strong>{String(task.name ?? '逆向任务')}</strong>
      {scalar(state, 'state')}
      <div>
        {scalar(task.deviceName)} · {scalar(task.agentId, 'agentId')} ·{' '}
        {scalar(task.updatedAt, 'updatedAt')}
      </div>
      {task.message ? <p>{String(task.message)}</p> : null}
      <Space wrap>
        {controls && typeof workorder === 'string' && controls.routes.includes('/workorders') && (
          <Link to={'/workorders?workorder=' + encodeURIComponent(workorder)}>查看工单</Link>
        )}
        {controls && next && controls.permissions.includes(next[0]!) && (
          <Button
            size="small"
            disabled={controls.busy || controls.running}
            onClick={() =>
              controls.onAsk('请为任务 ' + String(id) + ' 提出' + next[1] + '的确认单')
            }
          >
            提议{next[1]}
          </Button>
        )}
      </Space>
    </div>
  );
}
/** @param props 已确认或待处理的操作 @returns 原位更新状态的对话卡片 */
export default function MainbotPanel(props: Props) {
  const [confirming, setConfirming] = useState<MainbotAction | null>(null),
    [editing, setEditing] = useState<MainbotAction | null>(null);
  const { action } = props;
  const orders =
    action.toolName === 'create_workorders' && Array.isArray(action.arguments.workorders)
      ? action.arguments.workorders
      : [];
  const [excluded, setExcluded] = useState<number[]>([]);
  const selection = orders.filter((_, i) => !excluded.includes(i));
  const canConfirm = action.status === 'PENDING' && !props.running;
  const created =
    action.status === 'SUCCEEDED' && orders.length > 0 && Array.isArray(action.result.items)
      ? action.result.items
      : [];
  return (
    <section className="mainbot-business" aria-label="操作卡片">
      <header className="mainbot-panel-heading">
        <strong>{action.title}</strong>{' '}
        <div className="mainbot-action-state">
          <Tag color={statusColor(action.status)}>
            {action.status === 'SUCCEEDED' &&
            ['start_workorder', 'retry_execution'].includes(action.toolName)
              ? '已受理'
              : (mainbotStateNames[action.status] ?? action.status)}
          </Tag>
          <time>{mainbotTime(action.createdAt)}</time>
        </div>
      </header>
      <div className="mainbot-panel-content">
        {' '}
        {action.error && <Alert type="error" message={action.error} />}
        {orders.length ? (
          <>
            {orders.map((raw, i) => {
              const order = mainbotObject(raw) ?? {};
              const result = mainbotObject(created[i]);
              const name = String(order.name ?? '工单 ' + (i + 1));
              return (
                <div className="mainbot-plan-row" key={i}>
                  {canConfirm && orders.length > 1 && (
                    <Checkbox
                      aria-label={'选择' + name}
                      disabled={props.busy}
                      checked={!excluded.includes(i)}
                      onChange={(e) =>
                        setExcluded((old) =>
                          e.target.checked ? old.filter((v) => v !== i) : [...old, i],
                        )
                      }
                    />
                  )}
                  <details>
                    <summary>
                      {name}
                      {Array.isArray(order.sources) && <span>{order.sources.length} 项来源</span>}
                    </summary>
                    <MainbotValue value={order} />
                  </details>
                  {props.routes.includes('/workorders') && typeof result?.id === 'string' && (
                    <Link
                      aria-label={'查看' + name}
                      to={'/workorders?workorder=' + encodeURIComponent(result.id)}
                    >
                      查看
                    </Link>
                  )}
                </div>
              );
            })}
            {Object.keys(action.arguments).length > 1 && (
              <MainbotValue
                value={Object.fromEntries(
                  Object.entries(action.arguments).filter(([k]) => k !== 'workorders'),
                )}
              />
            )}
          </>
        ) : action.status === 'SUCCEEDED' ? (
          <details>
            <summary>操作参数</summary>
            <MainbotValue value={action.arguments} />
          </details>
        ) : (
          <MainbotValue value={action.arguments} />
        )}
        {action.status === 'SUCCEEDED' && (
          <>
            {created.length ? (
              <div className="mainbot-created">已创建 {created.length} 个工单草稿</div>
            ) : ['start_workorder', 'retry_execution'].includes(action.toolName) ? (
              <ExecutionStatus data={action.result} controls={props} />
            ) : (
              <MainbotValue value={businessValue(action.result)} compact />
            )}
          </>
        )}
        {created.length > 0 && props.permissions.includes('analysis.create') && !props.running && (
          <Button
            disabled={props.busy}
            onClick={() =>
              props.onAsk(
                '请为以下已创建的工单逐一提出开始逆向的确认单：' +
                  created.map((item) => mainbotObject(item)?.id).join('、'),
              )
            }
          >
            提议开始逆向
          </Button>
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
            {orders.length > 0 && (
              <Button
                disabled={props.busy || props.running || !selection.length}
                onClick={() =>
                  setEditing({
                    ...action,
                    arguments: { ...action.arguments, workorders: selection },
                  })
                }
              >
                {excluded.length ? '调整所选 ' + selection.length + ' 项' : '调整方案'}
              </Button>
            )}
            {!excluded.length && (
              <>
                <Button
                  type="primary"
                  disabled={!canConfirm || props.busy}
                  loading={props.busy}
                  onClick={() => setConfirming(action)}
                >
                  {props.running ? '等待本轮结束' : `确认${action.title}`}
                </Button>
              </>
            )}
          </Space>{' '}
        </footer>
      )}
      {confirming && canConfirm && (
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
            {Object.keys(confirming.arguments).length === 1 &&
            Array.isArray(confirming.arguments.workorders) ? (
              confirming.arguments.workorders.map((item, i) => (
                <MainbotValue key={i} value={item} />
              ))
            ) : (
              <MainbotValue value={confirming.arguments} />
            )}
          </div>
        </Modal>
      )}
      {editing && canConfirm && (
        <ReviseWorkorders
          action={editing}
          onClose={() => setEditing(null)}
          onSave={(value) => props.onRevise(editing, value)}
        />
      )}
    </section>
  );
}
