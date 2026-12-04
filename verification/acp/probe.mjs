/** ACP隔离验证客户端；仅供工程评估，不参与设备任务、认证发现或生产协议切换。 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, isAbsolute } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';

/**
 * 在临时配置目录启动ACP Agent；真实适配器须启用macOS网络/钥匙串拒绝策略，合成进程不接触宿主身份。
 * @param {{executable:string,args:string[],sandbox?:boolean,timeoutMs?:number,maxBytes?:number,maxEvents?:number}} command 固定绝对命令及参数；超时单位毫秒，额度单位字节/条，不允许为空；sandbox仅本次macOS实测支持。
 * @param {Function} operation 验证回调，接收连接、私有目录和事件集合；不得发送真实业务材料或修改事件。
 * @returns {Promise<unknown>} 回调返回的合成验证结果；失败不返回半成品。
 * @throws {Error} 握手、协议、额度、进程或超时失败；不附带Agent正文或stderr。
 */
export async function withAcpProbe(command, operation) {
  if (!['darwin', 'linux'].includes(process.platform)) throw new Error('ACP_PLATFORM_UNVERIFIED');
  if (command.sandbox && process.platform !== 'darwin') throw new Error('ACP_SANDBOX_UNVERIFIED');
  if (!isAbsolute(command.executable)) throw new Error('ACP_EXECUTABLE_REQUIRED');
  const home = await mkdtemp(join(tmpdir(), 'c2k-acp-probe-'));
  await mkdir(join(home, 'work'));
  await mkdir(join(home, 'tmp'));
  await mkdir(join(home, 'codex'));
  // Codex明确仅使用临时文件凭证，不允许默认钥匙串后端；真实握手同时在OS层拒绝securityd访问。
  await writeFile(join(home, 'codex/config.toml'), 'cli_auth_credentials_store = "file"\n', {
    mode: 0o600,
  });
  const profile =
    '(version 1)(allow default)(deny network*)(deny mach-lookup (global-name "com.apple.securityd"))';
  const child = spawn(
    command.sandbox ? '/usr/bin/sandbox-exec' : command.executable,
    command.sandbox ? ['-p', profile, command.executable, ...command.args] : command.args,
    {
      cwd: home,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      // 不继承宿主HOME、API Key、Git凭证、模型端点、代理或Node注入选项。
      env: {
        PATH: `${dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: home,
        USERPROFILE: home,
        XDG_CONFIG_HOME: join(home, 'config'),
        XDG_DATA_HOME: join(home, 'data'),
        XDG_CACHE_HOME: join(home, 'cache'),
        CODEX_HOME: join(home, 'codex'),
        CLAUDE_CONFIG_DIR: join(home, 'claude'),
        TMPDIR: join(home, 'tmp'),
        NO_BROWSER: '1',
        OPENCODE_DISABLE_AUTOUPDATE: '1',
        OPENCODE_DISABLE_DEFAULT_PLUGINS: '1',
        OPENCODE_DISABLE_MODELS_FETCH: '1',
        // Claude initialize会后台执行auth status；真实评估禁止启动其认证CLI。
        ...(command.sandbox ? { CLAUDE_CODE_EXECUTABLE: '/usr/bin/false' } : {}),
      },
    },
  );
  const exited = new Promise((resolve) => {
    child.once('close', resolve);
  });
  const events = [];
  let bytes = 0;
  let sessionId;
  let connection;
  let stopped = false;
  let stderrBytes = 0;
  let fail;
  const failure = new Promise((_, reject) => {
    fail = reject;
  });
  // 从创建时就接管拒绝，初始化/关闭间的异步失败不能成为未处理异常。
  void failure.catch(() => {});
  /** @returns {void} 父验证入口超时终止时先回收本探针拥有的进程组。 */
  function stopping() {
    fail(new Error('ACP_WORKER_STOPPED'));
  }
  process.once('SIGTERM', stopping);
  child.on('error', () => fail(new Error('ACP_PROCESS_FAILED')));
  child.stderr.on('data', (chunk) => {
    stderrBytes += chunk.length;
    if (stderrBytes > 64 * 1024) fail(new Error('ACP_STDERR_LIMIT'));
  });
  const app = client()
    .onRequest('session/request_permission', () => ({ outcome: { outcome: 'cancelled' } }))
    .onRequest('*', () => {
      throw new Error('ACP_CLIENT_CAPABILITY_DENIED');
    })
    .onNotification('session/update', ({ params }) => {
      // 同步投影保持事件顺序；只保留已确认会话和已知内容，不收集任意扩展字段。
      if (params.sessionId !== sessionId) return fail(new Error('ACP_SESSION_MISMATCH'));
      const update = params.update;
      let event;
      if (['agent_message_chunk', 'agent_thought_chunk'].includes(update.sessionUpdate)) {
        if (update.content.type !== 'text') return;
        event = { kind: update.sessionUpdate, text: update.content.text };
      } else if (['tool_call', 'tool_call_update'].includes(update.sessionUpdate)) {
        event = {
          kind: update.sessionUpdate,
          id: update.toolCallId,
          status: update.status,
          title: update.title,
        };
      } else return;
      bytes += Buffer.byteLength(JSON.stringify(event));
      if (bytes > (command.maxBytes ?? 1024 * 1024) || events.length >= (command.maxEvents ?? 1024))
        return fail(new Error('ACP_EVENT_LIMIT'));
      events.push(event);
    });
  connection = app.connect(
    ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout), {
      maxMessageBytes: 1024 * 1024,
    }),
  );
  void connection.closed.then(() => {
    if (!stopped) fail(new Error('ACP_CONNECTION_CLOSED'));
  });
  const timer = setTimeout(() => fail(new Error('ACP_TIMEOUT')), command.timeoutMs ?? 15000);
  try {
    return await Promise.race([
      failure,
      (async () => {
        const initialized = await connection.agent.request('initialize', {
          protocolVersion: PROTOCOL_VERSION,
          clientInfo: { name: 'code2knowledge-acp-probe', version: '0.1.0' },
          clientCapabilities: {
            fs: { readTextFile: false, writeTextFile: false },
            terminal: false,
          },
        });
        if (!initialized || typeof initialized !== 'object')
          throw new Error('ACP_INITIALIZE_INVALID');
        if (initialized.protocolVersion !== PROTOCOL_VERSION)
          throw new Error('ACP_VERSION_MISMATCH');
        validateInitialize(initialized);
        return operation({
          initialized,
          events,
          directory: join(home, 'work'),
          agent: connection.agent,
          processId: child.pid,
          /** @param {string} id Agent新建会话标识，不为空；只允许一次会话。 @returns {void} 绑定随后更新的会话。 @throws {Error} 标识非法或重复绑定。 */
          bindSession(id) {
            if (sessionId || typeof id !== 'string' || !id) throw new Error('ACP_SESSION_INVALID');
            sessionId = id;
          },
        });
      })(),
    ]);
  } finally {
    stopped = true;
    process.removeListener('SIGTERM', stopping);
    clearTimeout(timer);
    connection.close();
    // 仅回收本验证创建的进程组；不向设备daemon或真实CLI会话发送信号。
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        /* 子进程可能已退出。 */
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (child.pid) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* 已结束的进程组无需再次清理。 */
      }
    }
    await exited;
    await rm(home, { recursive: true, force: true });
  }
}

/**
 * 校验本报告消费的初始化字段；通用SDK request返回值不能代替契约校验。
 * @param {object} value Agent原始初始化结果，不可信；数组/空值/错误字段必须拒绝。
 * @returns {void} 当前报告所需类型合法；不宣称验证所有未来扩展。
 * @throws {Error} 能力、认证方法或其字段类型非法，不输出实际载荷。
 */
function validateInitialize(value) {
  const capabilities = value.agentCapabilities;
  if (
    !capabilities ||
    typeof capabilities !== 'object' ||
    Array.isArray(capabilities) ||
    (capabilities.loadSession !== undefined && typeof capabilities.loadSession !== 'boolean') ||
    (value.authMethods !== undefined &&
      (!Array.isArray(value.authMethods) ||
        value.authMethods.some(
          (m) =>
            !m || typeof m !== 'object' || typeof m.id !== 'string' || typeof m.name !== 'string',
        )))
  )
    throw new Error('ACP_INITIALIZE_INVALID');
}
