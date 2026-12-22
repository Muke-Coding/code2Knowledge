/** Mainbot 首页；对话由设备 ACP 执行，平台持久化会话和精确确认单，页面只调用固定浏览器接口。 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSystemScope } from '../systems/SystemScope';
import RecentWorkorders from '../workorders/RecentWorkorders';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Button,
  Collapse,
  Drawer,
  Form,
  Input,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  theme,
} from 'antd';
import {
  PaperClipOutlined,
  ArrowUpOutlined,
  CheckCircleOutlined,
  FileSearchOutlined,
  LaptopOutlined,
  FolderOutlined,
  LoadingOutlined,
  MessageOutlined,
  PlusOutlined,
  RobotOutlined,
  StopOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import type { CatalogSystem, Device, MainbotAction, MainbotSession, Session } from '@c2k/contracts';
import ExecutionAgentSelect from '../workorders/ExecutionAgentSelect';
import OperationNotice from '../../shared/ui/OperationNotice';
import MainbotMarkdown from './MainbotMarkdown';
import {
  PendingAttachments,
  MessageAttachments,
  mainbotAttachmentAccept,
} from './MainbotAttachments';
import MainbotPanel, { ToolContent } from './MainbotPanel';
import MainbotWorkorders from './MainbotWorkorders';
import {
  ApiFailure,
  cancelMainbotTurn,
  createMainbotSession,
  decideMainbotAction,
  failureMessage,
  deviceRuntimes,
  getMainbotSession,
  listDevices,
  listMainbotSystems,
  sendMainbotMessage,
} from '../../api';
import {
  mainbotDisplayMessages,
  mainbotReadingMessages,
  mainbotStateNames,
  mainbotToolData,
  mainbotToolNames,
} from '../../mainbot-model';
import '../../mainbot.css';

/** 新会话执行上下文；首次发送后固定，后续消息不能悄悄更换系统和设备。 */
interface Configuration {
  /** 已授权的业务系统；空字符串表示普通对话。 */
  systemId: string;
  /** 本人的执行设备。 */
  deviceId: string;
  /** 所选 Claude 或 Codex。 */
  agentId: string;
}

/** 单次用户意图的稳定请求键，网络失败后重试同一内容不重复入队。 */
interface PendingMessage {
  /** 新会话或当前会话的固定 UUID。 */
  sessionId: string;
  /** 用户消息的幂等 UUID。 */
  id: string;
  /** 本次明确输入。 */
  content: string;
  /** 创建时的配置摘要，只用于本次页面内判断，不保存凭证。 */
  configuration: string;
  /** 本次明确附件；创建会话后网络重试保持同一文件。 */
  files: File[];
}

/** @param value 固定服务端会话状态 @returns 是否存在设备处理中的轮次，不将界面 loading 当业务状态 */
function activeTurn(value: MainbotSession | null): boolean {
  return value !== null && ['QUEUED', 'RUNNING'].includes(value.state);
}

/** @param props 当前公开身份；服务端仍对每个会话和操作重新鉴权 @returns 集中对话、持久化历史和动态业务面板 */
export default function MainbotPage(props: {
  /** 当前浏览器公开会话，不含凭证。 */ session: Session;
}) {
  const { systemId: scopeId, choose } = useSystemScope();
  const [intent, setIntent] = useState<'analysis' | 'knowledge' | null>(null);
  const { token } = theme.useToken();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const selectedId = params.get('session') ?? '';
  const [form] = Form.useForm<Configuration>();
  const [systems, setSystems] = useState<CatalogSystem[]>([]),
    [devices, setDevices] = useState<Device[]>([]);
  const [configurationLoading, setConfigurationLoading] = useState(true),
    [configurationError, setConfigurationError] = useState(''),
    [reloadConfiguration, setReloadConfiguration] = useState(0);
  const [conversation, setConversation] = useState<MainbotSession | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  const [attachments, setAttachments] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const [previewWidth, setPreviewWidth] = useState(760);
  const [panel, setPanel] = useState(''),
    [panelExpanded, setPanelExpanded] = useState(false);
  const messagesEnd = useRef<HTMLDivElement>(null),
    messagesPane = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const busyRef = useRef(false),
    mutation = useRef(0),
    pending = useRef<PendingMessage | null>(null);
  const currentDeviceId = Form.useWatch('deviceId', form) as string | undefined;
  const running = activeTurn(conversation);
  const routes = useMemo(
    () => props.session.navigation.map((item) => item.path),
    [props.session.navigation],
  );
  const displayed = useMemo(
    () => mainbotDisplayMessages(conversation?.messages ?? []),
    [conversation?.messages],
  );
  const activeSession = useRef(selectedId);
  useEffect(() => {
    activeSession.current = selectedId;
  }, [selectedId]);
  const current = conversation?.id === selectedId ? conversation : null;
  const currentSystem = systems.find((item) => item.id === current?.systemId);
  const currentDevice = devices.find((item) => item.id === current?.deviceId);
  const availableDevices = devices.filter((item) => item.status !== 'REVOKED');

  // 侧栏新建是显式重置；即使已经位于空会话URL，也清除尚未发送的输入。
  useLayoutEffect(() => {
    if (!location.state?.mainbotNew) return;
    pending.current = null;
    setIntent(null);
    setInput('');
    setAttachments([]);
    setError('');
  }, [location.state?.mainbotNew]);

  useEffect(() => {
    let active = true;
    setConfigurationLoading(true);
    setConfigurationError('');
    void Promise.all([listMainbotSystems(), listDevices()])
      .then(async ([systemRows, deviceRows]) => {
        if (!active) return;
        setSystems(systemRows);
        setDevices(deviceRows);
        const online = deviceRows.filter((item) => item.status === 'ONLINE');

        if (online.length > 0 && !form.getFieldValue('deviceId')) {
          const inventories = await Promise.all(
            online.map(async (device) => {
              try {
                const result = await deviceRuntimes(device.id);
                const agents: unknown = JSON.parse(result.agents);
                return (
                  Array.isArray(agents) &&
                  agents.some(
                    (agent) =>
                      agent && ['claude', 'codex'].includes(agent.id) && agent.state === 'FOUND',
                  )
                );
              } catch {
                return false;
              }
            }),
          );
          if (active && !form.getFieldValue('deviceId'))
            form.setFieldValue('deviceId', online[Math.max(0, inventories.indexOf(true))]!.id);
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setSystems([]);
          setDevices([]);
          setConfigurationError(failureMessage(reason));
        }
      })
      .finally(() => {
        if (active) setConfigurationLoading(false);
      });
    return () => {
      active = false;
    };
  }, [form, reloadConfiguration]);

  useEffect(() => {
    let active = true,
      fetching = false;
    let timer: ReturnType<typeof setTimeout>;
    setConversation((old) => (old?.id === selectedId ? old : null));
    setPanel('');
    setPanelExpanded(false);
    setError('');
    if (!selectedId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    /** @returns 单飞重读会话；失败立即清除旧内容，防止撤权后继续展示或确认 */
    async function load(): Promise<void> {
      if (!active || fetching) return;
      clearTimeout(timer);
      fetching = true;
      const version = mutation.current;
      try {
        const value = await getMainbotSession(selectedId);
        if (active && version === mutation.current) {
          setConversation(value);
          setError('');
        }
      } catch (reason) {
        if (active && version === mutation.current) {
          setConversation(null);
          setPanel('');
          setError(failureMessage(reason));
          setLoading(false);
          active = false;
        }
      } finally {
        fetching = false;
        if (active) {
          setLoading(false);
          timer = setTimeout(() => void load(), 2000);
        }
      }
    }
    /** @returns 返回前台立即复核，不把浏览器焦点事件作为权限凭据 */
    function revalidate(): void {
      if (document.visibilityState === 'visible') void load();
    }
    void load();
    window.addEventListener('focus', revalidate);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener('focus', revalidate);
    };
  }, [selectedId, retry]);

  /** @param files 用户明确选择或粘贴的文件 @returns 保留有效附件；格式和单次传输错误在输入区提示，不静默忽略。 */
  function addAttachments(files: File[]): void {
    if (busy || running) return;
    const allowed = mainbotAttachmentAccept.split(',');
    if (files.some((file) => !allowed.includes('.' + file.name.split('.').at(-1)!.toLowerCase()))) {
      setError('不支持该附件格式，请选择图片、文本、PDF或Office文档');
      return;
    }
    const next = [...attachments, ...files];
    if (
      next.some((file) => !file.size) ||
      next.reduce((sum, file) => sum + file.size, 0) > 8 * 1024 * 1024
    ) {
      setError('附件不能为空，单次附件合计不能超过8MiB');
      return;
    }
    setError('');
    setAttachments(next);
  }

  useEffect(() => {
    if (pending.current?.sessionId !== selectedId) {
      pending.current = null;
      setAttachments([]);
    }
  }, [selectedId]);

  const latestContent = displayed.at(-1)?.content;
  // 新打开或切换会话时直接定位到最后一条；新增消息只在用户仍接近底部时跟随，避免打断阅读。
  useEffect(() => {
    const pane = messagesPane.current;
    if (!pane) return;
    const switched = pane.dataset.session !== selectedId;
    if (switched) {
      pane.dataset.session = selectedId;
      messagesEnd.current?.scrollIntoView({ block: 'end' });
      return;
    }
    if (pane.scrollHeight - pane.scrollTop - pane.clientHeight < 220)
      messagesEnd.current?.scrollIntoView({ block: 'end' });
  }, [selectedId, displayed.length, latestContent]);

  /** @param value 已通过响应契约的当前会话 @returns 替换当前版本并使旧在途读取失效 */
  function accept(value: MainbotSession): void {
    mutation.current++;
    setConversation(value);
  }

  /** @param content 本次用户意图；为空时使用输入框 @param revising 是否重新提议工单 @returns 明确发送后才创建会话和消息，网络失败保留原幂等键与输入 */
  async function send(content = input, revising = false): Promise<void> {
    if (busyRef.current || running || (!content.trim() && !attachments.length)) return;
    if (!content.trim()) content = '请分析附件。';
    let configuration: Configuration;
    try {
      configuration = current
        ? { systemId: current.systemId, deviceId: current.deviceId, agentId: current.agentId }
        : await form.validateFields();
    } catch {
      return;
    }
    if (!current && intent) {
      if (!configuration.systemId) {
        form.setFields([{ name: 'systemId', errors: ['请选择系统'] }]);
        return;
      }
      content =
        (intent === 'analysis'
          ? '分析当前系统的仓库。'
          : '仅检索当前系统已发布的知识，标注依据；没有匹配时说明缺失。') +
        '\n' +
        content.trim();
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    mutation.current++;
    const key = JSON.stringify([
      configuration,
      attachments.map((file) => [file.name, file.size, file.lastModified]),
    ]);
    if (
      !pending.current ||
      pending.current.content !== content.trim() ||
      pending.current.configuration !== key ||
      (selectedId && pending.current.sessionId !== selectedId)
    )
      pending.current = {
        sessionId: selectedId || crypto.randomUUID(),
        id: crypto.randomUUID(),
        content: content.trim(),
        configuration: key,
        files: attachments,
      };
    const request = pending.current;
    try {
      if (!current) {
        const created = await createMainbotSession({
          id: request.sessionId,
          title: content.trim().slice(0, 60),
          ...configuration,
          systemId: configuration.systemId || '',
        });
        accept(created);
        const next = new URLSearchParams();
        next.set('session', created.id);
        setParams(next);
      }
      const updated = await sendMainbotMessage(
        request.sessionId,
        request.id,
        request.content,
        request.files,
      );
      if (current && activeSession.current !== current.id) return;
      accept(updated);
      setIntent(null);
      setInput('');
      setAttachments([]);
      pending.current = null;
    } catch (reason) {
      setError(
        revising
          ? '旧方案已拒绝，修改未发送，请在输入框重试：' + failureMessage(reason)
          : failureMessage(reason),
      );
      if (reason instanceof ApiFailure && [401, 403, 404].includes(reason.status)) {
        setConversation(null);
        setPanel('');
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** @returns 取消当前模型轮次，不撤回已确认的工单或其他业务操作 */
  async function cancel(): Promise<void> {
    if (!current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    mutation.current++;
    try {
      accept(await cancelMainbotTurn(current.id));
      setNotice('已请求停止当前对话');
    } catch (reason) {
      setError(failureMessage(reason));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** @param action 服务端不可变确认单 @param decision 明确确认或拒绝 @returns 等待真实结果；重复点击由本地单飞和服务端幂等共同阻止 */
  async function decide(action: MainbotAction, decision: 'confirm' | 'reject'): Promise<void> {
    if (!current || busyRef.current || running) throw new Error('会话正在处理');
    busyRef.current = true;
    setBusy(true);
    setError('');
    mutation.current++;
    try {
      const result = await decideMainbotAction(current.id, action.id, decision);
      if (activeSession.current !== current.id) return;
      accept(result);
    } catch (reason) {
      if (activeSession.current !== current.id) throw reason;
      if (reason instanceof ApiFailure && [401, 403, 404].includes(reason.status)) {
        setConversation(null);
        setPanel('');
      }
      setError(failureMessage(reason));
      throw reason;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** @param action 原待确认单 @param value 用户编辑后的完整参数 @returns 拒绝旧单后提交修改意图，由设备重新提议并再次人工确认 */
  async function revise(action: MainbotAction, value: Record<string, unknown>): Promise<void> {
    if (input.trim()) {
      setError('请先发送或清空当前输入，再调整方案');
      throw new Error('输入未清空');
    }
    await decide(action, 'reject');
    if (activeSession.current !== current?.id) return;
    const intent = `请按以下参数调整工单方案并重新提出创建草稿的确认单，不要沿用已拒绝的方案：\n${JSON.stringify(value)}`;
    setInput(intent);
    await send(intent, true);
  }

  /** @returns 回到新的输入上下文；不隐式取消其他会话，不自动创建空会话或保存工单 */
  function newConversation(): void {
    if (busyRef.current) return;
    mutation.current++;
    pending.current = null;
    setParams(new URLSearchParams());
    setConversation(null);
    setPanel('');
    setError('');
    setIntent(null);
    setInput('');
    setAttachments([]);
  }

  const canViewOrders =
    props.session.navigation.some((item) => item.visible && item.path === '/workorders') &&
    props.session.permissions.includes('analysis.read');
  const selectedSystem = systems.some((row) => row.id === scopeId) ? scopeId : '';
  useEffect(() => {
    form.setFieldValue('systemId', selectedSystem || undefined);
  }, [form, selectedSystem, selectedId]);
  /** @param mode 操作意图 @returns 只准备操作，不覆盖输入或替用户发起设备任务。 */
  function prepare(mode: 'analysis' | 'knowledge') {
    setIntent(mode);
    if (!selectedSystem && systems.length === 1) choose(systems[0]!.id);
    if (mode === 'knowledge' && input === '按业务域拆分逆向工单，先给出方案。') setInput('');
    if (mode === 'analysis' && !input.trim()) setInput('按业务域拆分逆向工单，先给出方案。');
    inputRef.current?.focus();
  }
  const preview = displayed.find((m) => m.id === panel && m.kind === 'tool');
  const previewData = preview && mainbotToolData(preview.content);
  const workorderActions =
    current?.actions.filter((action) =>
      ['create_workorders', 'start_workorder'].includes(action.toolName),
    ) ?? [];
  const receipts = new Set<string>();
  const actions = new Map(current?.actions.map((action) => [action.id, action]));
  const inline = new Map<string, MainbotAction>();
  for (const message of displayed) {
    if (message.role !== 'tool' || message.kind !== 'tool') continue;
    const payload = mainbotToolData(message.content);
    const id = payload?.actionId;
    if (
      payload &&
      current?.actions.some(
        (a) =>
          a.toolName === message.toolName &&
          ((a.id === id && payload.status === 'REJECTED') ||
            (a.status === 'SUCCEEDED' && JSON.stringify(a.result) === JSON.stringify(payload))),
      )
    ) {
      receipts.add(message.id);
      continue;
    }
    if (
      workorderActions.some((action) => action.id === id && action.toolName === message.toolName)
    ) {
      receipts.add(message.id);
      continue;
    }
    if (typeof id !== 'string') continue;
    const action = actions.get(id);
    if (action && action.toolName === message.toolName) {
      inline.set(message.id, action);
      actions.delete(id);
    }
  }
  /** @param action 持久化确认单 @returns 仅允许服务端已登记的操作 */
  function card(action: MainbotAction) {
    if (['create_workorders', 'start_workorder'].includes(action.toolName)) return null;
    return (
      <MainbotPanel
        key={action.id}
        action={action}
        busy={busy}
        running={running}
        onDecision={decide}
        onRevise={revise}
        routes={routes}
        permissions={props.session.permissions}
        onAsk={(intent) => {
          if (input.trim()) {
            setError('请先发送或清空当前输入');
            return;
          }
          setInput(intent);
          inputRef.current?.focus();
        }}
      />
    );
  }
  const panelView =
    current && previewData && preview ? (
      <ToolContent name={preview.toolName} data={previewData} routes={routes} />
    ) : null;
  const hasContent = Boolean(current?.messages.length || current?.actions.length);
  return (
    <section
      className={`mainbot-page${hasContent ? ' mainbot-active' : ''}`}
      style={{ fontFamily: token.fontFamily, fontSize: token.fontSize }}
      aria-label="Mainbot 工作区"
    >
      <h1>首页</h1>
      {notice && <OperationNotice type="success" message={notice} onClose={() => setNotice('')} />}
      <div className="mainbot-conversation">
        <header className="mainbot-toolbar">
          <div className="mainbot-conversation-heading">
            {current ? (
              <>
                <span className="mainbot-conversation-title" title={current.title}>
                  {current.title}
                </span>
                <Tag
                  color={running ? 'processing' : current.state === 'FAILED' ? 'error' : 'default'}
                >
                  {mainbotStateNames[current.state]}
                </Tag>
              </>
            ) : (
              <span className="mainbot-empty-heading" aria-hidden />
            )}
          </div>
          {current && (
            <div className="mainbot-context">
              <span>{currentSystem?.name ?? (current.systemId ? '所选系统' : '普通对话')}</span>
              <span>{currentDevice?.name ?? '所选设备'}</span>
              <span className="mainbot-cli">
                <img src={`/agents/${current.agentId}.svg`} alt="" className="agent-brand" />
                {current.agentId === 'claude' ? 'Claude Code' : 'Codex'}
              </span>
              {currentDevice?.status === 'OFFLINE' && <Tag>设备离线</Tag>}
            </div>
          )}
          <Space size={4}>
            <Button
              className="mainbot-session-actions"
              icon={<PlusOutlined />}
              disabled={busy}
              onClick={newConversation}
            >
              新建会话
            </Button>
          </Space>
        </header>

        {error && (
          <Alert
            className="mainbot-error"
            type="error"
            showIcon
            message={error}
            action={
              selectedId && !current ? (
                <Button size="small" onClick={() => setRetry((value) => value + 1)}>
                  重新读取
                </Button>
              ) : undefined
            }
          />
        )}
        {loading && !current ? (
          <div className="mainbot-loading" role="status">
            <Spin />
            <span>正在读取会话</span>
          </div>
        ) : selectedId && !current ? null : (
          <>
            {hasContent ? (
              <div
                ref={messagesPane}
                className="mainbot-messages"
                tabIndex={0}
                aria-label="对话记录"
              >
                {mainbotReadingMessages(displayed.filter((m) => !receipts.has(m.id))).map(
                  (message) =>
                    message.activity ? (
                      <div
                        className="mainbot-event mainbot-activity"
                        key={`activity-${message.id}`}
                      >
                        <Collapse
                          ghost
                          size="small"
                          items={[
                            {
                              key: message.id,
                              label: `已完成 ${message.activity.length} 项操作`,
                              children: message.activity.map((item) => (
                                <ToolEvent
                                  key={item.id}
                                  message={item}
                                  routes={routes}
                                  onPreview={() => setPanel(item.id)}
                                />
                              )),
                            },
                          ]}
                        />
                      </div>
                    ) : inline.has(message.id) ? (
                      card(inline.get(message.id)!)
                    ) : message.kind === 'tool' || message.kind === 'thinking' ? (
                      <div className="mainbot-event" key={message.id}>
                        {message.kind === 'tool' ? (
                          <ToolEvent
                            message={message}
                            routes={routes}
                            onPreview={() => setPanel(message.id)}
                          />
                        ) : (
                          <Collapse
                            ghost
                            size="small"
                            items={[
                              {
                                key: message.id,
                                label: '思考过程',
                                children: <MainbotMarkdown content={message.content} />,
                              },
                            ]}
                          />
                        )}
                      </div>
                    ) : (
                      <article
                        key={message.id}
                        className={`mainbot-message mainbot-message-${message.role}${message.kind === 'error' ? ' mainbot-message-error' : ''}${message.continuation ? ' mainbot-message-continuation' : ''}`}
                      >
                        <div className="mainbot-message-avatar" aria-hidden>
                          {message.role === 'user' ? (
                            props.session.displayName.slice(0, 1)
                          ) : (
                            <RobotOutlined />
                          )}
                        </div>
                        <div className="mainbot-message-content">
                          <div className="mainbot-message-name">
                            {message.role === 'user' ? '你' : 'Mainbot'}
                          </div>
                          <MainbotMarkdown content={message.content} />
                          {message.attachments?.length ? (
                            <MessageAttachments
                              sessionId={selectedId}
                              attachments={message.attachments}
                            />
                          ) : null}
                        </div>
                      </article>
                    ),
                )}
                {Array.from(actions.values()).map(card)}
                {workorderActions.length > 0 && (
                  <MainbotWorkorders
                    key={current?.id}
                    actions={workorderActions}
                    busy={busy}
                    running={running}
                    onDecision={decide}
                    onRevise={revise}
                    routes={routes}
                    permissions={props.session.permissions}
                    onAsk={(intent) => {
                      if (!input.trim()) setInput(intent);
                    }}
                  />
                )}
                {running && (
                  <div className="mainbot-turn-state" role="status" aria-live="polite">
                    <LoadingOutlined spin />
                    {current?.state === 'QUEUED' ? '等待所选设备处理' : '正在处理'}
                  </div>
                )}
                {current?.error && <Alert type="error" showIcon message={current.error} />}
                <div ref={messagesEnd} />
              </div>
            ) : (
              <div className="mainbot-welcome">
                <img className="mainbot-hero-logo" src="/logo.svg" alt="" />
                <h2>Code2Knowledge</h2>
              </div>
            )}
            <div className="mainbot-compose-area">
              <Form
                form={form}
                component="div"
                layout="vertical"
                disabled={busy || configurationLoading}
                className={`mainbot-input-card${!current ? ' mainbot-input-card-new' : ''}`}
              >
                {!current && (
                  <div className="mainbot-configuration">
                    {configurationError && (
                      <Alert
                        type="error"
                        message={configurationError}
                        action={
                          <Button
                            size="small"
                            onClick={() => setReloadConfiguration((value) => value + 1)}
                          >
                            重试
                          </Button>
                        }
                      />
                    )}
                    <div className="mainbot-configuration-fields">
                      <Form.Item name="systemId" className="mainbot-system-picker" label="系统">
                        <Select
                          aria-label="系统"
                          onChange={(id: string | undefined) => choose(id ?? '')}
                          allowClear
                          prefix={<FolderOutlined aria-hidden />}
                          variant="borderless"
                          placeholder="选择系统（可选）"
                          showSearch
                          optionFilterProp="label"
                          options={systems.map((item) => ({ value: item.id, label: item.name }))}
                          notFoundContent="暂无获授权系统"
                          loading={configurationLoading}
                        />
                      </Form.Item>
                    </div>
                  </div>
                )}
                <div className="mainbot-composer">
                  {!current && intent && (
                    <Tag
                      className="mainbot-intent"
                      color="blue"
                      closable
                      onClose={() => setIntent(null)}
                    >
                      {intent === 'analysis' ? '分析系统' : '知识问答'}
                    </Tag>
                  )}
                  {attachments.length > 0 && (
                    <PendingAttachments
                      files={attachments}
                      disabled={busy || running}
                      onRemove={(index) =>
                        setAttachments((rows) => rows.filter((_, i) => i !== index))
                      }
                    />
                  )}
                  <input
                    ref={fileInput}
                    type="file"
                    style={{ display: 'none' }}
                    multiple
                    accept={mainbotAttachmentAccept}
                    aria-label="选择附件文件"
                    onChange={(event) => {
                      addAttachments(Array.from(event.target.files ?? []));
                      event.target.value = '';
                    }}
                  />
                  <Input.TextArea
                    ref={(element) => {
                      inputRef.current = element?.resizableTextArea?.textArea ?? null;
                    }}
                    aria-label="发送给 Mainbot 的消息"
                    placeholder={
                      !current && intent === 'knowledge'
                        ? '输入要查询的业务问题…'
                        : '描述目标，或继续提问…'
                    }
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    autoSize={{ minRows: 2, maxRows: 7 }}
                    disabled={busy || Boolean(selectedId && !current)}
                    onPaste={(event) => {
                      const files = Array.from(event.clipboardData.files);
                      if (files.length) {
                        event.preventDefault();
                        addAttachments(files);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === 'Enter' &&
                        !event.shiftKey &&
                        !event.nativeEvent.isComposing
                      ) {
                        event.preventDefault();
                        void send();
                      }
                    }}
                  />
                  <div className="mainbot-composer-footer">
                    <Tooltip title="添加文件或图片">
                      <Button
                        type="text"
                        icon={<PaperClipOutlined />}
                        aria-label="添加文件或图片"
                        disabled={busy || running || Boolean(selectedId && !current)}
                        onClick={() => fileInput.current?.click()}
                      />
                    </Tooltip>
                    {!current ? (
                      <div className="mainbot-execution-pickers">
                        <Form.Item
                          name="deviceId"
                          className="mainbot-device-picker"
                          label="设备"
                          rules={[{ required: true, message: '请选择在线设备' }]}
                        >
                          <Select
                            aria-label="设备"
                            prefix={<LaptopOutlined aria-hidden />}
                            variant="borderless"
                            placeholder="选择在线设备"
                            showSearch
                            optionFilterProp="label"
                            onChange={() => form.setFieldValue('agentId', undefined)}
                            options={availableDevices.map((item) => ({
                              value: item.id,
                              label: `${item.name}${item.status === 'OFFLINE' ? ' · 离线' : ''}`,
                              disabled: item.status !== 'ONLINE',
                            }))}
                            notFoundContent="暂无本人设备"
                            loading={configurationLoading}
                          />
                        </Form.Item>
                        <Form.Item
                          name="agentId"
                          className="mainbot-cli-picker"
                          rules={[{ required: true, message: '请选择执行 CLI' }]}
                        >
                          <ExecutionAgentSelect deviceId={currentDeviceId} autoSelect compact />
                        </Form.Item>
                      </div>
                    ) : (
                      <span className="mainbot-composer-hint">Enter 发送 · Shift + Enter 换行</span>
                    )}
                    {running ? (
                      <Button icon={<StopOutlined />} loading={busy} onClick={() => void cancel()}>
                        停止
                      </Button>
                    ) : (
                      <Tooltip title="发送">
                        <Button
                          type="primary"
                          shape="circle"
                          icon={<ArrowUpOutlined />}
                          aria-label="发送消息"
                          loading={busy}
                          disabled={
                            (!input.trim() && !attachments.length) ||
                            configurationLoading ||
                            (!current && Boolean(configurationError)) ||
                            Boolean(selectedId && !current)
                          }
                          onClick={() => void send()}
                        />
                      </Tooltip>
                    )}
                  </div>
                </div>
              </Form>
              {!hasContent && !current && (
                <>
                  <div className="mainbot-starters">
                    {props.session.permissions.includes('source.analyze') && (
                      <Button
                        disabled={busy || configurationLoading}
                        className="mainbot-shortcut mainbot-shortcut-analyze"
                        icon={<FileSearchOutlined />}
                        onClick={() => prepare('analysis')}
                      >
                        分析系统
                      </Button>
                    )}
                    {canViewOrders && (
                      <Link className="mainbot-shortcut mainbot-orders-link" to="/workorders">
                        <span className="ant-btn-icon">
                          <UnorderedListOutlined aria-hidden />
                        </span>
                        查看工单
                      </Link>
                    )}
                    {props.session.permissions.includes('knowledge.read') && (
                      <Button
                        disabled={busy || configurationLoading}
                        className="mainbot-shortcut mainbot-shortcut-knowledge"
                        icon={<MessageOutlined />}
                        onClick={() => prepare('knowledge')}
                      >
                        查询知识
                      </Button>
                    )}
                  </div>
                  {canViewOrders && !selectedId && (
                    <RecentWorkorders key={scopeId} systemId={scopeId} />
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
      <Drawer
        title={preview ? mainbotToolNames[preview.toolName] : '知识预览'}
        extra={
          <Button onClick={() => setPanelExpanded((v) => !v)}>
            {panelExpanded ? '恢复宽度' : '全屏'}
          </Button>
        }
        aria-label="知识预览"
        width={panelExpanded ? '100vw' : 'min(' + previewWidth + 'px, 100vw)'}
        rootClassName="mainbot-business-drawer"
        open={Boolean(panelView)}
        onClose={() => {
          setPanel('');
          setPanelExpanded(false);
        }}
        destroyOnHidden
      >
        {!panelExpanded && (
          <div
            role="separator"
            aria-label="调整知识预览宽度"
            aria-orientation="vertical"
            aria-valuenow={previewWidth}
            aria-valuemin={440}
            aria-valuemax={1600}
            tabIndex={0}
            className="mainbot-preview-resize"
            onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
            onPointerMove={(event) => {
              if (event.currentTarget.hasPointerCapture(event.pointerId))
                setPreviewWidth(Math.max(440, Math.min(1600, window.innerWidth - event.clientX)));
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault();
                setPreviewWidth((v) =>
                  Math.max(440, Math.min(1600, v + (event.key === 'ArrowLeft' ? 40 : -40))),
                );
              }
            }}
          />
        )}{' '}
        {panelView}
      </Drawer>
    </section>
  );
}
/** @param props 设备事件或平台工具结果 @returns 内联进度、折叠结果或只读预览入口 */
function ToolEvent(props: {
  /** 按调用合并后的消息。 */ message: MainbotSession['messages'][number];
  /** 允许跳转的页面。 */ routes: string[];
  /** 用户主动查看产物。 */ onPreview: () => void;
}) {
  const { message } = props;
  const data = mainbotToolData(message.content);
  const preview = ['list_artifacts', 'read_artifact', 'get_knowledge'].includes(message.toolName);
  const [expanded, setExpanded] = useState(message.toolName === 'get_execution_status');
  const readable = message.state === 'done' && data && !data.actionId;
  return (
    <section aria-label="工具结果" className="mainbot-tool-result">
      <button
        className="mainbot-tool-button"
        type="button"
        disabled={!readable}
        aria-expanded={readable && !preview ? expanded : undefined}
        onClick={() => (preview ? props.onPreview() : setExpanded((v) => !v))}
      >
        {message.state === 'running' ? (
          <LoadingOutlined spin />
        ) : message.state === 'error' ? (
          <StopOutlined />
        ) : (
          <CheckCircleOutlined />
        )}
        <span>{mainbotToolNames[message.toolName] ?? message.toolName ?? '工具调用'}</span>
        <span className="mainbot-event-state">
          {message.state === 'error'
            ? '失败'
            : message.state === 'running'
              ? '执行中'
              : message.toolName === 'get_execution_status'
                ? '已查询'
                : '已完成'}
        </span>
        {readable && <span>{preview ? '预览' : expanded ? '收起' : '展开'}</span>}
      </button>
      {readable && expanded && !preview && (
        <div className="mainbot-tool-content">
          <ToolContent name={message.toolName} data={data} routes={props.routes} />
        </div>
      )}
    </section>
  );
}
