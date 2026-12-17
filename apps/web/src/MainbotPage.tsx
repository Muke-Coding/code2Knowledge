/** Mainbot 首页；对话由设备 ACP 执行，平台持久化会话和精确确认单，页面只调用固定浏览器接口。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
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
  Table,
  Tag,
  Tooltip,
} from 'antd';
import {
  ArrowUpOutlined,
  CheckCircleOutlined,
  FileSearchOutlined,
  LaptopOutlined,
  FolderOutlined,
  HistoryOutlined,
  LoadingOutlined,
  MessageOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  StopOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons';
import type { CatalogSystem, Device, MainbotAction, MainbotSession, Session } from '@c2k/contracts';
import ExecutionAgentSelect from './ExecutionAgentSelect';
import OperationNotice from './OperationNotice';
import MainbotMarkdown from './MainbotMarkdown';
import MainbotPanel from './MainbotPanel';
import {
  ApiFailure,
  cancelMainbotTurn,
  createMainbotSession,
  decideMainbotAction,
  failureMessage,
  deviceRuntimes,
  getMainbotSession,
  listDevices,
  listMainbotSessions,
  listMainbotSystems,
  sendMainbotMessage,
} from './api';
import {
  mainbotDisplayMessages,
  mainbotStateNames,
  mainbotTime,
  mainbotToolData,
  mainbotToolNames,
} from './mainbot-model';
import './mainbot.css';

/** 新会话执行上下文；首次发送后固定，后续消息不能悄悄更换系统和设备。 */
interface Configuration {
  /** 已授权的业务系统。 */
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
}

/** @param value 固定服务端会话状态 @returns 是否存在设备处理中的轮次，不将界面 loading 当业务状态 */
function activeTurn(value: MainbotSession | null): boolean {
  return value !== null && ['QUEUED', 'RUNNING'].includes(value.state);
}

/** @param props 当前公开身份；服务端仍对每个会话和操作重新鉴权 @returns 集中对话、持久化历史和动态业务面板 */
export default function MainbotPage(props: {
  /** 当前浏览器公开会话，不含凭证。 */ session: Session;
}) {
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
  const [input, setInput] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false),
    [history, setHistory] = useState<MainbotSession[]>([]),
    [historyLoading, setHistoryLoading] = useState(false),
    [historyError, setHistoryError] = useState('');
  const [panel, setPanel] = useState(''),
    [panelExpanded, setPanelExpanded] = useState(false);
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 1050px)').matches);
  const messagesEnd = useRef<HTMLDivElement>(null),
    messagesPane = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const busyRef = useRef(false),
    mutation = useRef(0),
    pending = useRef<PendingMessage | null>(null),
    lastPanel = useRef('');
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
  const current = conversation?.id === selectedId ? conversation : null;
  const currentSystem = systems.find((item) => item.id === current?.systemId);
  const currentDevice = devices.find((item) => item.id === current?.deviceId);
  const availableDevices = devices.filter((item) => item.status !== 'REVOKED');

  // 侧栏新建是显式重置；即使已经位于空会话URL，也清除尚未发送的输入。
  useEffect(() => {
    if (!location.state?.mainbotNew) return;
    pending.current = null;
    setInput('');
    setError('');
  }, [location.state]);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 1050px)');
    /** @returns 仅切换业务面板的浮层形态，保持当前对象与对话 */
    function sync(): void {
      setMobile(query.matches);
    }
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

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
        if (systemRows.length === 1 && !form.getFieldValue('systemId'))
          form.setFieldValue('systemId', systemRows[0]!.id);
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
    lastPanel.current = '';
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

  useEffect(() => {
    if (!historyOpen) return;
    let active = true;
    setHistoryLoading(true);
    setHistoryError('');
    setHistory([]);
    void listMainbotSessions()
      .then((value) => {
        if (active) setHistory(value);
      })
      .catch((reason: unknown) => {
        if (active) setHistoryError(failureMessage(reason));
      })
      .finally(() => {
        if (active) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [historyOpen]);

  // 新结果只自动展开一次；用户关闭面板后，普通轮询不能反复将其打开。
  useEffect(() => {
    if (!current) return;
    const action = current.actions.filter((item) => item.status === 'PENDING').at(-1);
    const tool = displayed
      .filter((item) => item.role === 'tool' && mainbotToolData(item.content))
      .at(-1);
    const next = action ? `action:${action.id}` : tool ? `tool:${tool.id}` : '';
    if (next && next !== lastPanel.current) {
      lastPanel.current = next;
      setPanel(next);
    }
  }, [current, displayed]);

  const latestContent = displayed.at(-1)?.content;
  useEffect(() => {
    const pane = messagesPane.current;
    if (pane && pane.scrollHeight - pane.scrollTop - pane.clientHeight < 180)
      messagesEnd.current?.scrollIntoView({ block: 'end' });
  }, [displayed.length, latestContent]);

  /** @param value 已通过响应契约的当前会话 @returns 替换当前版本并使旧在途读取失效 */
  function accept(value: MainbotSession): void {
    mutation.current++;
    setConversation(value);
  }

  /** @param content 本次用户意图；为空时使用输入框 @returns 明确发送后才创建会话和消息，网络失败保留原幂等键与输入 */
  async function send(content = input): Promise<void> {
    if (busyRef.current || running || !content.trim()) return;
    let configuration: Configuration;
    try {
      configuration = current
        ? { systemId: current.systemId, deviceId: current.deviceId, agentId: current.agentId }
        : await form.validateFields();
    } catch {
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    mutation.current++;
    const key = JSON.stringify(configuration);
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
      };
    const request = pending.current;
    try {
      if (!current) {
        const created = await createMainbotSession({
          id: request.sessionId,
          title: content.trim().slice(0, 60),
          ...configuration,
        });
        accept(created);
        const next = new URLSearchParams();
        next.set('session', created.id);
        setParams(next);
      }
      const updated = await sendMainbotMessage(request.sessionId, request.id, request.content);
      accept(updated);
      setInput('');
      pending.current = null;
    } catch (reason) {
      setError(failureMessage(reason));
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
      accept(await decideMainbotAction(current.id, action.id, decision));
      setNotice(decision === 'confirm' ? '操作已处理，请查看执行结果' : '已拒绝此操作');
    } catch (reason) {
      setError(failureMessage(reason));
      throw reason;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** @param action 原待确认单 @param value 用户编辑后的完整参数 @returns 拒绝旧单后提交修改意图，由设备重新提议并再次人工确认 */
  async function revise(action: MainbotAction, value: Record<string, unknown>): Promise<void> {
    await decide(action, 'reject');
    const intent = `请按以下参数调整工单方案并重新提出创建草稿的确认单，不要沿用已拒绝的方案：\n${JSON.stringify(value)}`;
    setInput(intent);
    await send(intent);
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
    setInput('');
    lastPanel.current = '';
  }

  const panelView =
    current && panel ? (
      <MainbotPanel
        session={current}
        selected={panel}
        onSelect={setPanel}
        onClose={() => {
          setPanel('');
          setPanelExpanded(false);
        }}
        expanded={panelExpanded}
        onExpand={() => setPanelExpanded((value) => !value)}
        busy={busy}
        running={running}
        onDecision={decide}
        onRevise={revise}
        routes={routes}
      />
    ) : null;
  const hasContent = Boolean(current?.messages.length);
  return (
    <section
      className={`mainbot-page${hasContent ? ' mainbot-active' : ''}${panelView && !mobile ? ' mainbot-with-panel' : ''}${panelExpanded && !mobile && panelView ? ' mainbot-panel-expanded' : ''}`}
      aria-label="Mainbot 工作区"
    >
      <h1>首页</h1>
      {notice && <OperationNotice type="success" message={notice} onClose={() => setNotice('')} />}
      <div className="mainbot-conversation">
        <header className="mainbot-toolbar">
          <div className="mainbot-conversation-heading">
            {current ? (
              <>
                <span className="mainbot-conversation-title">{current.title}</span>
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
          <Space size={4}>
            {current &&
              !panel &&
              (current.actions.length > 0 ||
                current.messages.some(
                  (item) => item.role === 'tool' && mainbotToolData(item.content),
                )) && (
                <Tooltip title="打开业务面板">
                  <Button
                    type="text"
                    aria-label="打开业务面板"
                    icon={<UnorderedListOutlined />}
                    onClick={() => setPanel(lastPanel.current)}
                  />
                </Tooltip>
              )}
            <Tooltip title="历史会话">
              <Button
                type="text"
                icon={<HistoryOutlined />}
                aria-label="历史会话"
                className="mainbot-session-actions"
                disabled={busy}
                onClick={() => setHistoryOpen(true)}
              />
            </Tooltip>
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
        {current && (
          <div className="mainbot-context">
            <span>{currentSystem?.name ?? '当前系统'}</span>
            <span>{currentDevice?.name ?? '所选设备'}</span>
            <span className="mainbot-cli">
              <img src={`/agents/${current.agentId}.svg`} alt="" className="agent-brand" />
              {current.agentId === 'claude' ? 'Claude Code' : 'Codex'}
            </span>
            {currentDevice?.status === 'OFFLINE' && <Tag>设备离线</Tag>}
          </div>
        )}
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
                {displayed.map((message) =>
                  message.kind === 'tool' || message.kind === 'thinking' ? (
                    <div className="mainbot-event" key={message.id}>
                      {message.kind === 'tool' ? (
                        <button
                          className="mainbot-tool-button"
                          type="button"
                          onClick={() => {
                            if (mainbotToolData(message.content)) setPanel(`tool:${message.id}`);
                          }}
                          disabled={!mainbotToolData(message.content)}
                        >
                          {message.state === 'running' ? (
                            <LoadingOutlined spin />
                          ) : message.state === 'error' ? (
                            <StopOutlined />
                          ) : (
                            <CheckCircleOutlined />
                          )}
                          <span>
                            {mainbotToolNames[message.toolName] ?? message.toolName ?? '工具调用'}
                          </span>
                          <span className="mainbot-event-state">
                            {message.state === 'error'
                              ? '失败'
                              : message.state === 'running'
                                ? '执行中'
                                : '已完成'}
                          </span>
                        </button>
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
                      className={`mainbot-message mainbot-message-${message.role}${message.kind === 'error' ? ' mainbot-message-error' : ''}`}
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
                      </div>
                    </article>
                  ),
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
                      <Form.Item
                        name="systemId"
                        className="mainbot-system-picker"
                        label="系统"
                        rules={[{ required: true, message: '请选择系统' }]}
                      >
                        <Select
                          aria-label="系统"
                          prefix={<FolderOutlined aria-hidden />}
                          variant="borderless"
                          placeholder="选择系统"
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
                  <Input.TextArea
                    ref={(element) => {
                      inputRef.current = element?.resizableTextArea?.textArea ?? null;
                    }}
                    aria-label="发送给 Mainbot 的消息"
                    placeholder="描述目标，或继续提问…"
                    value={input}
                    onChange={(event) => setInput(event.target.value)}
                    autoSize={{ minRows: 2, maxRows: 7 }}
                    disabled={busy || Boolean(selectedId && !current)}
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
                            !input.trim() ||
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
                <div className="mainbot-starters">
                  <Button
                    className="mainbot-shortcut mainbot-shortcut-analyze"
                    icon={<FileSearchOutlined />}
                    onClick={() => {
                      setInput('分析当前系统的仓库，按业务域拆分逆向工单，先提出方案。');
                      inputRef.current?.focus();
                    }}
                  >
                    <span>分析系统</span>
                    <span className="mainbot-shortcut-arrow" aria-hidden>
                      ↗
                    </span>
                  </Button>
                  <Button
                    className="mainbot-shortcut mainbot-shortcut-tasks"
                    icon={<UnorderedListOutlined />}
                    onClick={() => {
                      setInput('查看当前系统的逆向工单及执行状态。');
                      inputRef.current?.focus();
                    }}
                  >
                    <span>查看任务</span>
                    <span className="mainbot-shortcut-arrow" aria-hidden>
                      ↗
                    </span>
                  </Button>
                  <Button
                    className="mainbot-shortcut mainbot-shortcut-knowledge"
                    icon={<MessageOutlined />}
                    onClick={() => {
                      setInput('检索当前系统已经发布的知识。');
                      inputRef.current?.focus();
                    }}
                  >
                    <span>查询知识</span>
                    <span className="mainbot-shortcut-arrow" aria-hidden>
                      ↗
                    </span>
                  </Button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
      {!mobile && panelView}
      <Drawer
        title={null}
        width="min(760px, 100vw)"
        open={mobile && Boolean(panelView)}
        onClose={() => {
          setPanel('');
          setPanelExpanded(false);
        }}
        closable={false}
        styles={{ body: { padding: 0 } }}
        destroyOnHidden
      >
        {mobile && panelView}
      </Drawer>
      <Drawer
        title="历史会话"
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        width={620}
        extra={
          <Button
            icon={<ReloadOutlined />}
            aria-label="刷新历史会话"
            onClick={() => {
              setHistoryOpen(false);
              window.setTimeout(() => setHistoryOpen(true), 0);
            }}
          />
        }
      >
        {historyError && <Alert type="error" message={historyError} />}
        <Table<MainbotSession>
          rowKey="id"
          loading={historyLoading}
          dataSource={history}
          scroll={{ x: 450 }}
          pagination={history.length ? { pageSize: 10, showSizeChanger: false } : false}
          columns={[
            { title: '会话', dataIndex: 'title', ellipsis: true },
            {
              title: '状态',
              dataIndex: 'state',
              width: 100,
              render: (value: string) => <Tag>{mainbotStateNames[value] ?? value}</Tag>,
            },
            {
              title: '更新时间',
              dataIndex: 'updatedAt',
              width: 130,
              render: (value: string) => mainbotTime(value),
            },
            {
              title: '操作',
              width: 72,
              align: 'center',
              render: (_: unknown, row: MainbotSession) => (
                <Button
                  type="link"
                  disabled={busy}
                  onClick={() => {
                    setHistoryOpen(false);
                    mutation.current++;
                    pending.current = null;
                    setInput('');
                    const next = new URLSearchParams();
                    next.set('session', row.id);
                    setParams(next);
                  }}
                >
                  打开
                </Button>
              ),
            },
          ]}
        />
      </Drawer>
    </section>
  );
}
