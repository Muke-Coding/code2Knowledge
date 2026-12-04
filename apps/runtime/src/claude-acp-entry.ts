/** 固定Claude ACP v1入口；拥有独立进程组，父进程失联或关闭时有界回收整个组。 */
import { serveAcp } from '@agentclientprotocol/claude-agent-acp';
const server = serveAcp({ log: () => undefined, error: () => undefined }, { protocols: 'v1' });
const parent = process.ppid;
let closing: Promise<void> | undefined;
/** 关闭会话与CLI，超过宽限则终止本次私有进程组。 @returns 已完成关闭，不代表业务成功 */
function close(): Promise<void> {
  if (closing) return closing;
  closing = (async () => {
    const force = setTimeout(() => {
      try {
        if (process.platform === 'win32') process.exit(1);
        process.kill(-process.pid, 'SIGKILL');
      } catch {
        process.exit(1);
      }
    }, 800);
    try {
      await server.dispose();
    } finally {
      clearTimeout(force);
    }
  })();
  return closing;
}
const watchdog = setInterval(() => {
  if (process.platform !== 'win32' && process.ppid !== parent)
    void close().finally(() => process.exit(1));
}, 250);
process.once('SIGTERM', () => {
  void close().finally(() => process.exit(0));
});
try {
  await server.closed;
} finally {
  clearInterval(watchdog);
  await close();
}
