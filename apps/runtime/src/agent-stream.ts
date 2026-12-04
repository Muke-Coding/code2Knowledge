/** 执行日志传输层；stdout为设备规范化协议、stderr为诊断提示、runtime为固定设备操作。原始CLI管道由独立本机诊断通道保留。 */
import { publishWorkerMessage } from './worker-ipc.js';
/** 当前子执行器已合并的输出片段，按父进程收到的顺序提交。 */
interface PendingOutput {
  /** stdout/stderr保留投影管道，runtime标识设备操作，三者共享观察顺序。 */
  stream: 'stdout' | 'stderr' | 'runtime';
  /** 未编码的规范化日志字节，不能包含设备父进程凭证。 */
  bytes: Buffer;
}
/** 本进程待发送队列；每片最多4096字节，单次尝试由父进程限制总预算。 */
let pending: PendingOutput[] = [];
/** 200ms合并小块；CLI结束和异常路径都显式刷新，不遗失尾部错误。 */
let timer: ReturnType<typeof setTimeout> | undefined;
/** @returns 按接收顺序发送日志输出；无任务IPC时不向平台写入，不写控制台 */
export function flushAgentOutput(): void {
  clearTimeout(timer);
  timer = undefined;
  const ready = pending;
  pending = [];
  for (const part of ready)
    publishWorkerMessage({ stream: part.stream, data: part.bytes.toString('base64') });
}
/**
 * @param stream 当前输出来源；stdout/stderr为CLI语义投影，runtime为固定设备操作，不采集stdin
 * @param chunk 规范化日志字节；包含ANSI、回车和跨块UTF8时仍逐字节保留
 * @returns 合并同管道相邻字节并分片；消费者可注入以验证不失真
 */
export function publishAgentOutput(stream: 'stdout' | 'stderr' | 'runtime', chunk: Buffer): void {
  if (!process.send) return;
  for (let offset = 0; offset < chunk.length; ) {
    const last = pending[pending.length - 1];
    const count = Math.min(
      4096 - (last?.stream === stream ? last.bytes.length : 0),
      chunk.length - offset,
    );
    if (count === 0) {
      flushAgentOutput();
      continue;
    }
    const bytes = Buffer.from(chunk.subarray(offset, offset + count));
    if (last?.stream === stream) last.bytes = Buffer.concat([last.bytes, bytes]);
    else pending.push({ stream, bytes });
    offset += count;
    if (pending.length >= 8 || pending[pending.length - 1]!.bytes.length === 4096)
      flushAgentOutput();
  }
  if (pending.length && !timer) timer = setTimeout(flushAgentOutput, 200);
}

/**
 * 格式化设备执行日志；调用方只传固定操作描述，不得传凭证、命令参数、源码或异常原文。
 * @param message 当前实际开始或完成的操作，不为空，不代表模型进度百分比
 * @returns 带UTC时间和运行时前缀的独立终端行，便于区分CLI日志输出
 */
export function executionLogBytes(message: string): Buffer {
  return Buffer.from(`\r\n[运行时 ${new Date().toISOString()}] ${message}\r\n`, 'utf8');
}
/**
 * 将设备操作写入同一IPC输出流；先刷新CLI尾部，保持观察顺序，日志字节不修改。
 * @param message 固定设备操作描述，不含来源正文、身份或本机路径
 * @returns 日志立即进入父进程回传队列；无IPC时不写控制台
 */
export function publishExecutionLog(message: string): void {
  flushAgentOutput();
  publishAgentOutput('runtime', executionLogBytes(message));
  flushAgentOutput();
}
