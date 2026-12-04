/** 真实适配器评估子进程；将SDK诊断隔离在stderr，仅stdout回传白名单握手结论。 */
import { withAcpProbe } from './probe.mjs';

try {
  const result = await withAcpProbe(
    { executable: process.argv[2], args: process.argv.slice(3), sandbox: true },
    async ({ initialized }) => ({
      status: 'PASS',
      protocolVersion: initialized.protocolVersion,
      loadSession: initialized.agentCapabilities.loadSession === true,
      authMethodCount: initialized.authMethods?.length ?? 0,
      agentVersion:
        typeof initialized.agentInfo?.version === 'string' &&
        /^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][a-zA-Z0-9.-]+)?$/.test(initialized.agentInfo.version)
          ? initialized.agentInfo.version
          : null,
    }),
  );
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  // 仅固定分类和值域内协议错误码进入报告，不回传异常消息、数据或stderr。
  process.stdout.write(
    JSON.stringify({
      status: 'FAIL',
      reason: '初始化未通过',
      category: [
        'ACP_TIMEOUT',
        'ACP_CONNECTION_CLOSED',
        'ACP_PROCESS_FAILED',
        'ACP_INITIALIZE_INVALID',
        'ACP_VERSION_MISMATCH',
        'ACP_STDERR_LIMIT',
      ].includes(error.message)
        ? error.message
        : 'ACP_REMOTE_ERROR',
      protocolErrorCode: typeof error.code === 'number' ? error.code : null,
    }),
  );
}
