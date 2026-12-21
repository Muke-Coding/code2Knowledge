/** ACP v1设备会话客户端；仅stdio、单会话与任务MCP，不提供宿主文件或终端权限。 */
import { MainbotAttachmentFailure } from './mainbot-attachments.js';
import { toolSummary } from './acp-tool-summary.js';
import { currentAgentTask } from './agent-task-context.js';

import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { spawn } from 'node:child_process';
import { prepareAcpProcess } from './acp-windows-job.js';
import { terminateProcess } from './platform-process.js';
import { Readable, Transform, Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { AnalysisFailure } from './analysis-failure.js';
import { sendWorkerMessage } from './worker-ipc.js';
import { publishAgentOutput, flushAgentOutput } from './agent-stream.js';
/** 会话事件协议，平台展示不依赖ACP扩展字段，产物正文始终走单独校验通道。 */
export interface AgentSessionEvent {
  /** 设备观察时间，历史版本缺失。 */
  at?: string;
  /** 仅记录本轮协议明确报告的用量。 */
  tokens?: number;
  /** 固定设备事件版本。 */
  type: 'c2k.agent';
  /** 单次调用内稳定条目标识；不得复用其他批次。 */
  id: string;
  /** 思考、工具、提示或执行结果；不将工具运行成功当任务成功。 */
  kind: 'thinking' | 'tool' | 'notice' | 'error';
  /** 本次增量或状态正文，不包含认证扩展。 */
  text: string;
  /** 工具的白名单参数摘要；未提供时沿用既有值，不包含正文或认证字段。 */
  input?: string;
  /** 已识别工具的中文名称；无值时保持旧协议标题。 */
  title?: string;
  /** 条目的观察状态，不替代平台任务状态。 */
  state: 'running' | 'done' | 'error';
}
/** 当前会话已观察的工具元数据；参数更新不能将结束状态回退为运行中。 */
interface ToolDetails {
  /** 首次出现时固定的日志ID；跨模型轮次迟到更新仍回填同一条目。 */
  eventId: string;
  /** 起始事件的供应商工具名，用于后续参数投影。 */
  name: string;
  /** 最近观察的运行或结束状态，不表示任务整体成功。 */
  state: AgentSessionEvent['state'];
}
/** 固定适配器进程输入；调用方只可使用本机受信入口，不从平台接收命令。 */
export interface AcpCommand {
  /** 设备自检只创建空会话，不提交提示词。 */
  probeOnly?: boolean;
  /** 当前Mainbot轮次显式授权的图片，不写入日志。 */
  images?: { /** 已验证图片类型。 */ mimeType: string; /** 图片Base64。 */ data: string }[];
  /** 绝对程序路径。 */
  executable: string;
  /** 固定参数，不含材料或凭证。 */
  args: string[];
  /** 本次最小模型环境，不包含设备Bearer。 */
  env: Record<string, string>;
  /** 私有工作目录，不指向源码仓库。 */
  directory: string;
  /** 父任务取消及预算；必须提供。 */
  signal: AbortSignal;
  /** 当前授权材料，仅通过ACP prompt发送。 */
  prompt: string;
  /** 固定供应商会话选项，不允许平台覆盖。 */
  meta: Record<string, unknown>;
  /** 握手/会话创建预算毫秒，缺省30秒。 */
  setupTimeoutMs?: number;
  /** 仅供独立协议探针设置预算毫秒；正式任务不设置整体执行时限。 */
  timeoutMs?: number;
  /** 内部任务请求队列；仅任务域设置，独立调用缺省。 */
  turns?: AcpTurns;
  /** 上游正常关闭宽限毫秒；Codex App Server需要至少2秒关闭监督器。 */
  closeTimeoutMs?: number;
  /** 锁定Codex适配器的正文带messageId；无ID警告只作为提示，不参与产物JSON。 */
  messageIdsRequired?: boolean;
  /** 仅用于替换事件接收器的隔离测试；生产默认写受权日志IPC。 */
  onEvent?: (event: AgentSessionEvent) => void;
}
/**
 * 运行一次ACP会话，正常结束必须是end_turn；取消先通知Agent再有界关闭子进程。
 * @param command 已固定入口、环境及授权材料，事件和原始诊断分离传递
 * @returns 独立探针的Agent正文；工作区模式产物从受控文件读取，尚未代表业务校验通过
 * @throws {AnalysisFailure} 握手、认证、跨会话事件、工具调用、进程关闭或预算失败；不透传底层错误正文
 */
async function runAcpConnection(command: AcpCommand): Promise<string> {
  command.signal.throwIfAborted();
  const launch = await prepareAcpProcess(command);
  const child = spawn(launch.executable, launch.args, {
    cwd: command.directory,
    env: command.env,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
  let exitCode: number | null = null;
  const closed = new Promise<void>((resolve) =>
    child.once('close', (code) => {
      exitCode = code;
      resolve();
    }),
  );
  let terminalError: Error | undefined;
  /** @param reason 已脱敏会话错误 @returns 唤醒当前失败等待，不输出底层载荷 */
  let failed: (reason: Error) => void = () => undefined;
  const failure = new Promise<never>((_resolve, reject) => {
    failed = (error) => {
      terminalError ??= error;
      reject(error);
    };
  });
  void failure.catch(() => undefined);
  let sessionId: string | undefined;
  let text = '',
    events = 0,
    thought = '';
  let finished = false;
  let shuttingDown = false;
  let invocation = randomUUID();
  const workspace = currentAgentTask()?.workspace;
  const mainbot = currentAgentTask()?.mainbot;
  const hasTools = Boolean(workspace || mainbot);
  const emit =
    command.onEvent ??
    ((event: AgentSessionEvent) => {
      publishAgentOutput(
        'stdout',
        Buffer.from(JSON.stringify({ ...event, at: new Date().toISOString() }) + '\n'),
      );
    });
  /** @returns 固定失败分类；底层错误不能携带模型响应或账号详情。 */
  function fail(): void {
    failed(new AnalysisFailure('MODEL_FAILED'));
  }
  /** @returns 刷新相邻思考增量，单块至多16KiB；结束与取消都刷新尾部。 */
  function flush(): void {
    if (thought)
      emit({
        type: 'c2k.agent',
        id: invocation + ':thought',
        kind: 'thinking',
        text: thought,
        state: 'running',
      });
    thought = '';
  }
  const flushTimer = setInterval(() => {
    try {
      flush();
    } catch {
      fail();
    }
  }, 200);
  /**
   * 保留stdout/stderr的设备诊断原字节，禁止把未知ACP字段上传平台。
   * @param stream 原始管道名称
   * @param bytes 本次接收字节
   * @returns 诊断进入有背压IPC；累计量不作为任务失败条件
   * @throws {AnalysisFailure} IPC实际断开或发送失败
   */
  async function diagnostic(stream: 'stdout' | 'stderr', bytes: Buffer): Promise<void> {
    if (!command.probeOnly && process.send)
      for (let offset = 0; offset < bytes.length; offset += 16384)
        await sendWorkerMessage({
          diagnostic: stream,
          data: bytes.subarray(offset, offset + 16384).toString('base64'),
        });
  }
  let lineBytes = 0;
  const input = new Transform({
    /** @param chunk 原始stdout字节 @param _encoding Node流编码标记 @param callback 有背压流回调 @returns IPC背压后交给SDK；父进程断开由任务取消处理 */
    transform(chunk: Buffer, _encoding, callback) {
      // 在SDK吞掉超长消息错误前拒绝本行；上限包含JSON封套，避免无限行内存。
      for (const byte of chunk) {
        lineBytes = byte === 10 ? 0 : lineBytes + 1;
        if (lineBytes > 17 * 1024 * 1024) {
          const error = new AnalysisFailure('MODEL_OUTPUT_LIMIT');
          failed(error);
          callback(error);
          return;
        }
      }
      void diagnostic('stdout', chunk).then(
        () => callback(null, chunk),
        (error: unknown) => callback(error instanceof Error ? error : new Error('ACP诊断失败')),
      );
    },
  });
  input.on('error', (error) => {
    if (!shuttingDown || error instanceof AnalysisFailure)
      failed(
        error instanceof AnalysisFailure || error instanceof MainbotAttachmentFailure
          ? error
          : new AnalysisFailure('MODEL_FAILED'),
      );
  });
  child.stdout.on('error', fail);
  child.stdout.pipe(input);
  child.on('error', fail);
  child.stdin.on('error', () => {
    if (!shuttingDown) fail();
  });
  const stderr = (async () => {
    for await (const bytes of child.stderr) await diagnostic('stderr', Buffer.from(bytes));
  })();
  void stderr.catch((error: unknown) =>
    failed(
      error instanceof AnalysisFailure || error instanceof MainbotAttachmentFailure
        ? error
        : new AnalysisFailure('MODEL_FAILED'),
    ),
  );
  const authorizedToolCalls = new Set<string>();
  const toolDetails = new Map<string, ToolDetails>();
  const app = client()
    .onRequest('session/request_permission', ({ params }) => {
      // 供应商权限请求必须关联当前会话、此前观察到的自有MCP工具调用；绝不授权宿主能力。
      if (
        hasTools &&
        sessionId &&
        params.sessionId === sessionId &&
        params._meta?.is_mcp_tool_approval === true &&
        authorizedToolCalls.has(params.toolCall.toolCallId)
      ) {
        const option = params.options.find((item) => item.kind === 'allow_once');
        if (option) {
          authorizedToolCalls.delete(params.toolCall.toolCallId);
          return { outcome: { outcome: 'selected' as const, optionId: option.optionId } };
        }
      }
      fail();
      return { outcome: { outcome: 'cancelled' as const } };
    })
    .onRequest('*', () => {
      fail();
      throw new Error('ACP_CLIENT_CAPABILITY_DENIED');
    })
    .onNotification('session/update', ({ params }) => {
      if (!sessionId || params.sessionId !== sessionId) return fail();
      events++;
      const update = params.update;
      if (
        update.sessionUpdate === 'agent_message_chunk' ||
        update.sessionUpdate === 'agent_thought_chunk'
      ) {
        if (update.content.type !== 'text') return fail();
        if (update.sessionUpdate === 'agent_message_chunk') {
          if (
            command.messageIdsRequired &&
            !('messageId' in update && typeof update.messageId === 'string' && update.messageId)
          ) {
            emit({
              type: 'c2k.agent',
              id: invocation + ':notice:' + events,
              kind: 'notice',
              text: 'Agent 返回本机诊断提示，详情保留在设备',
              state: 'done',
            });
          } else if (hasTools) {
            emit({
              type: 'c2k.agent',
              id: invocation + ':message',
              kind: 'notice',
              text: update.content.text,
              state: 'running',
            });
          } else text += update.content.text;
        } else {
          thought += update.content.text;
          if (Buffer.byteLength(thought) >= 16384) flush();
        }
      } else if (
        update.sessionUpdate === 'tool_call' ||
        update.sessionUpdate === 'tool_call_update'
      ) {
        if (!hasTools) {
          fail();
          return;
        }
        if (
          update.sessionUpdate === 'tool_call' &&
          update._meta?.is_mcp_tool_call === true &&
          update.rawInput &&
          typeof update.rawInput === 'object'
        ) {
          const raw = update.rawInput as Record<string, unknown>;
          if (
            (mainbot && raw.server === 'c2k_mainbot' && mainbot.tools.includes(String(raw.tool))) ||
            (workspace &&
              raw.server === 'c2k_knowledge' &&
              [
                'list_files',
                'read_file',
                'search_files',
                'write_asset',
                'write_object',
                'read_asset',
                'check_assets',
              ].includes(String(raw.tool)))
          )
            authorizedToolCalls.add(update.toolCallId);
        }
        if (update.status === 'completed' || update.status === 'failed')
          authorizedToolCalls.delete(update.toolCallId);
        const previous =
          update.sessionUpdate === 'tool_call' ? undefined : toolDetails.get(update.toolCallId);
        const name = update.sessionUpdate === 'tool_call' ? update.title : (previous?.name ?? '');
        const summary = toolSummary(name, update.rawInput);
        const state =
          update.status === 'failed'
            ? 'error'
            : update.status === 'completed'
              ? 'done'
              : previous?.state === 'done' || previous?.state === 'error'
                ? previous.state
                : 'running';
        const eventId = previous?.eventId ?? invocation + ':tool:' + update.toolCallId;
        toolDetails.set(update.toolCallId, { eventId, name, state });
        emit({
          type: 'c2k.agent',
          id: eventId,
          ...summary,
          ...(summary.title && update.rawInput !== undefined ? { input: summary.input ?? '' } : {}),
          kind: 'tool',
          text: update.sessionUpdate === 'tool_call' ? update.title : '',
          state,
        });
      }
      // 模型列表、账号和供应商扩展不进入平台日志。
    });
  const connection = app.connect(
    ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(input) as unknown as ReadableStream<Uint8Array>,
      { maxMessageBytes: 17 * 1024 * 1024 },
    ),
  );
  void connection.closed.then(() => {
    if (!finished && !shuttingDown) fail();
  });
  /** @returns 发送取消后立即拒绝业务等待，finally负责协议宽限和进程回收。 */
  function abort(): void {
    failed(
      command.signal.reason instanceof Error ? command.signal.reason : new Error('ACP_CANCELLED'),
    );
  }
  command.signal.addEventListener('abort', abort, { once: true });
  if (command.signal.aborted) abort();
  const timer = command.timeoutMs
    ? setTimeout(() => failed(new AnalysisFailure('ANALYSIS_TIMEOUT')), command.timeoutMs)
    : undefined;
  let setupTimer: ReturnType<typeof setTimeout> | undefined = setTimeout(
    fail,
    command.setupTimeoutMs ?? 30000,
  );
  let output: string | undefined;
  try {
    output = await Promise.race([
      failure,
      (async () => {
        const initialized = await connection.agent.request('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          clientInfo: { name: 'code2knowledge-runtime', version: '0.1.0' },
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
        });
        if (initialized.protocolVersion !== PROTOCOL_VERSION || !initialized.agentCapabilities)
          throw new AnalysisFailure('MODEL_FAILED');
        let turn: AcpTurn | null = command.turns
          ? await command.turns.next()
          : { prompt: command.prompt, phase: 'SINGLE', images: command.images };
        while (turn) {
          command.signal.throwIfAborted();
          text = '';
          events = 0;
          thought = '';
          invocation = randomUUID();
          // 连续任务只建立一个会话；不使用任意字节阈值或阶段切换强制重建。
          if (!sessionId) {
            setupTimer ??= setTimeout(fail, command.setupTimeoutMs ?? 30000);
            if (sessionId) await connection.agent.request('session/close', { sessionId });
            const created = await connection.agent.request('session/new', {
              cwd: command.directory,
              mcpServers: mainbot
                ? [
                    {
                      name: 'c2k_mainbot',
                      command: process.execPath,
                      args: [
                        fileURLToPath(new URL('./mainbot-mcp.js', import.meta.url)),
                        mainbot.manifest,
                      ],
                      env: [],
                    },
                  ]
                : workspace
                  ? [
                      {
                        name: 'c2k_knowledge',
                        command: process.execPath,
                        args: [
                          fileURLToPath(new URL('./knowledge-mcp.js', import.meta.url)),
                          workspace,
                        ],
                        env: [],
                      },
                    ]
                  : [],
              _meta: command.meta,
            });
            if (
              typeof created.sessionId !== 'string' ||
              !created.sessionId ||
              created.sessionId.length > 512
            )
              throw new AnalysisFailure('MODEL_FAILED');
            sessionId = created.sessionId;
            // Codex上游未命名会话会另启默认模型生成标题；固定命名阻止无关模型请求。
            if (command.messageIdsRequired)
              await connection.agent.request('session/set_title', {
                sessionId,
                title: 'Code2Knowledge',
              });
            emit({
              type: 'c2k.agent',
              id: invocation + ':session',
              kind: 'notice',
              text: 'ACP 会话已就绪',
              state: 'running',
            });
          }
          clearTimeout(setupTimer);
          setupTimer = undefined;
          if (command.probeOnly) {
            finished = true;
            return '';
          }
          if (turn.images?.length && !initialized.agentCapabilities.promptCapabilities?.image)
            throw new MainbotAttachmentFailure(
              '所选CLI的ACP适配器未声明图片输入能力，请新建对话选择支持图片的CLI，或重新发送文字描述。',
            );
          const result = await connection.agent.request('session/prompt', {
            sessionId,
            prompt: [
              { type: 'text', text: turn.prompt },
              ...(turn.images ?? []).map((image) => ({ type: 'image' as const, ...image })),
            ],
          });
          command.signal.throwIfAborted();
          const usage = (
            result as {
              /** 适配器返回的可选用量。 */ usage?: {
                /** 本次调用总令牌数。 */ totalTokens?: number;
              };
            }
          ).usage?.totalTokens;
          if (typeof usage === 'number' && Number.isSafeInteger(usage) && usage >= 0)
            emit({
              type: 'c2k.agent',
              id: invocation + ':usage',
              kind: 'notice',
              text: '',
              state: 'done',
              tokens: usage,
            });
          if ((result as { stopReason?: string }).stopReason !== 'end_turn')
            throw new AnalysisFailure('MODEL_FAILED');
          flush();
          if (!command.turns) {
            finished = true;
            return text;
          }
          emit({
            type: 'c2k.agent',
            id: invocation + ':session',
            kind: 'notice',
            text: '',
            state: 'done',
          });
          command.turns.complete(text);
          turn = await command.turns.next();
        }
        finished = true;
        return '';
      })(),
    ]);
  } catch (error) {
    command.signal.throwIfAborted();
    terminalError ??=
      error instanceof AnalysisFailure || error instanceof MainbotAttachmentFailure
        ? error
        : new AnalysisFailure('MODEL_FAILED');
  } finally {
    clearInterval(flushTimer);
    clearTimeout(timer);
    clearTimeout(setupTimer);
    command.signal.removeEventListener('abort', abort);
    if (!finished && sessionId) {
      // ACP取消只是通知，不是停止确认；迟到的正文不会返回业务调用者。
      // 写入通知后继续给对端处理时间；堵塞的写入也不会让取消无限等待。
      let grace: ReturnType<typeof setTimeout> | undefined;
      const notification = connection.agent
        .notify('session/cancel', { sessionId })
        .catch(() => undefined);
      await Promise.race([
        closed,
        new Promise<void>((resolve) => {
          grace = setTimeout(resolve, 300);
        }),
      ]);
      clearTimeout(grace);
      void notification;
    }
    finished = true;
    try {
      flush();
      flushAgentOutput();
    } catch {
      terminalError ??= new AnalysisFailure('EXECUTION_LOG_FAILED');
    }
    shuttingDown = true;
    connection.close();
    child.stdin.end();
    /** @param milliseconds 排空或退出宽限毫秒 @returns 子进程已关闭则立即完成，否则预算到期完成 */
    async function waitClosed(milliseconds: number): Promise<void> {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        closed,
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, milliseconds);
        }),
      ]);
      clearTimeout(timeout);
    }
    /** @param signal 仅发送给本次独立进程组 @returns 进程不存在时忽略，不触碰其他任务 */
    function stopGroup(signal: NodeJS.Signals): void {
      if (!child.pid) return;
      if (process.platform === 'win32') {
        if (signal === 'SIGKILL') terminateProcess(child);
        return;
      }
      try {
        process.kill(-child.pid, signal);
      } catch {
        /* 已退出的私有进程组无需再次关闭。 */
      }
    }
    await waitClosed(command.closeTimeoutMs ?? 400);
    if (exitCode === null) {
      stopGroup('SIGTERM');
      await waitClosed(700);
    }
    // 即使组长已退出，后代仍可能持有管道；独立进程组允许安全清理所有后代。
    stopGroup('SIGKILL');
    await waitClosed(300);
    input.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
    await stderr.catch((error: unknown) => {
      terminalError ??=
        error instanceof AnalysisFailure || error instanceof MainbotAttachmentFailure
          ? error
          : new AnalysisFailure('MODEL_FAILED');
    });
    await launch.cleanup();
    if (output !== undefined && exitCode !== 0)
      terminalError ??= new AnalysisFailure('MODEL_FAILED');
  }
  command.signal.throwIfAborted();
  if (terminalError) {
    if (
      terminalError instanceof AnalysisFailure &&
      terminalError.code === 'MODEL_FAILED' &&
      workspace &&
      !command.probeOnly
    ) {
      publishAgentOutput(
        'stdout',
        Buffer.from(
          JSON.stringify({
            type: 'c2k.agent',
            id: invocation + ':failure',
            kind: 'notice',
            state: 'failed',
            text: sessionId
              ? 'ACP 会话已建立，模型调用或会话结束失败，请检查模型连接和认证'
              : 'ACP 会话建立失败，请检查 CLI 安装与兼容性',
            at: new Date().toISOString(),
          }) + '\n',
        ),
      );
    }
    throw terminalError;
  }
  emit({ type: 'c2k.agent', id: invocation + ':session', kind: 'notice', text: '', state: 'done' });
  return output ?? '';
}

/** 单次串行提示请求；phase由设备编排提供，不接受平台协议选择。 */
interface AcpTurn {
  /** 当前请求授权图片，只在当前轮次发送。 */
  images?: AcpCommand['images'];
  /** 当前阶段或独立批次输入，只在设备进程内持有。 */
  prompt: string;
  /** 会话上下文隔离阶段。 */
  phase: string;
}
/** 连接内部的请求队列，不持久化提示词。 */
interface AcpTurns {
  /** @returns 下一请求；任务结束返回null */
  next(): Promise<AcpTurn | null>;
  /** @param text 本轮完整正文 @returns 唤醒当前业务请求，不将部分正文当成功 */
  complete(text: string): void;
}
/** 单任务单供应商连接队列；同一时间只允许一个业务请求。 */
class TaskAcpConnection implements AcpTurns {
  /** 等待下一轮输入的协议唤醒器。 */
  private waiter: ((turn: AcpTurn | null) => void) | undefined;
  /** 尚未被协议循环领取的单一请求。 */
  private pending: AcpTurn | undefined;
  /** 当前业务请求，只在完整end_turn后交付。 */
  private result:
    | {
        /** @param text 完整正文 @returns 完成本轮业务请求 */
        resolve: (text: string) => void;
        /** @param error 脱敏协议异常或取消原因 @returns 拒绝当前请求 */
        reject: (error: unknown) => void;
      }
    | undefined;
  /** 首次连接失败，后续请求不可隐式重启。 */
  private failure: unknown;
  /** 关闭期间拒绝新增请求。 */
  private closing = false;
  /** 完整进程生命周期，结束后仍须校验退出状态。 */
  private running: Promise<string>;
  /** @param command 固定供应商入口与任务取消信号，所有后续请求必须来自同一任务域 */
  constructor(command: AcpCommand) {
    const persistent = { ...command, turns: this };
    delete persistent.timeoutMs;
    this.running = runAcpConnection(persistent);
    void this.running.catch((error: unknown) => {
      this.failure = error;
      this.result?.reject(error);
      this.result = undefined;
    });
  }
  /** @returns 已入队请求或等待下一请求，关闭后返回null */
  next(): Promise<AcpTurn | null> {
    if (this.pending) {
      const turn = this.pending;
      this.pending = undefined;
      return Promise.resolve(turn);
    }
    if (this.closing) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.waiter = resolve;
    });
  }
  /** @param text 已正常结束的本轮完整正文 @returns 完成请求并允许下一轮串行调用 */
  complete(text: string): void {
    const result = this.result;
    this.result = undefined;
    result?.resolve(text);
  }
  /** @param turn 当前阶段输入 @returns 当前请求结果；并发、失效、已关闭时拒绝，不排队隐式执行 */
  request(turn: AcpTurn): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.closing || this.result) return Promise.reject(new AnalysisFailure('MODEL_FAILED'));
    return new Promise((resolve, reject) => {
      this.result = { resolve, reject };
      if (this.waiter) {
        const waiter = this.waiter;
        this.waiter = undefined;
        waiter(turn);
      } else this.pending = turn;
    });
  }
  /** @returns 不再接受提示，回收连接、进程组及身份执行边界 */
  async close(): Promise<void> {
    this.closing = true;
    if (this.waiter) {
      this.waiter(null);
      this.waiter = undefined;
    }
    await this.running;
  }
}
/**
 * 同一任务复用ACP连接与适当会话；独立探针保留一次完整启动关闭校验。
 * @param command 固定入口、最小身份环境和当前请求，不允许跨任务共享
 * @returns 本轮完整正文，任务成功还须等待任务域关闭检查
 * @throws {Error} 取消、协议失败、非法并发或进程关闭失败
 */
export async function runAcpSession(command: AcpCommand): Promise<string> {
  const task = currentAgentTask();
  if (command.probeOnly || !task) return runAcpConnection(command);
  let resource = task.resources.get(command.directory) as TaskAcpConnection | undefined;
  if (!resource) {
    resource = new TaskAcpConnection(command);
    task.resources.set(command.directory, resource);
  }
  return resource.request({ prompt: command.prompt, phase: task.phase, images: command.images });
}
