/** 原始Agent输出测试；合成IPC验证stdout/stderr、ANSI、NUL、跨字节UTF8及分片顺序，不调用外部模型。 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishAgentOutput, flushAgentOutput, publishExecutionLog } from './agent-stream.js';
/** 合成IPC捕获结构，不含真实CLI或设备配置。 */
interface OutputChunk {
  /** 原始输出管道。 */
  stream: 'stdout' | 'stderr' | 'runtime';
  /** 标准Base64字节。 */
  data: string;
}
await test('原样保留全部输出和控制字节，同管道合并、跨管道按观察顺序记录', () => {
  const original = process.send;
  const messages: OutputChunk[] = [];
  process.send = ((message: OutputChunk) => {
    messages.push(message);
    return true;
  }) as NonNullable<typeof process.send>;
  try {
    const first = Buffer.from('\u001b[32m中文🙂\r覆盖\u0000\u001b[0m\n');
    for (const byte of first) publishAgentOutput('stdout', Buffer.from([byte]));
    publishAgentOutput('stderr', Buffer.from('工具错误与系统事件原样保留\n'));
    publishAgentOutput('stdout', Buffer.from('{"type":"system","arbitrary":"unchanged"}\n'));
    flushAgentOutput();
    assert.deepEqual(
      messages.map((part) => part.stream),
      ['stdout', 'stderr', 'stdout'],
    );
    assert.deepEqual(Buffer.from(messages[0]!.data, 'base64'), first);
    assert.equal(
      Buffer.from(messages[1]!.data, 'base64').toString(),
      '工具错误与系统事件原样保留\n',
    );
    assert.match(Buffer.from(messages[2]!.data, 'base64').toString(), /unchanged/);
  } finally {
    if (original) process.send = original;
    else delete process.send;
  }
});
await test('大输出按4096原始字节分片，重组后逐字节相同', () => {
  const original = process.send;
  const messages: OutputChunk[] = [];
  process.send = ((message: OutputChunk) => {
    messages.push(message);
    return true;
  }) as NonNullable<typeof process.send>;
  try {
    const originalBytes = Buffer.from('中文🙂'.repeat(3000));
    publishAgentOutput('stdout', originalBytes);
    flushAgentOutput();
    assert.ok(messages.every((part) => Buffer.from(part.data, 'base64').length <= 4096));
    assert.deepEqual(
      Buffer.concat(messages.map((part) => Buffer.from(part.data, 'base64'))),
      originalBytes,
    );
  } finally {
    if (original) process.send = original;
    else delete process.send;
  }
});

await test('运行时日志刷新原始CLI尾部后按序插入，保留原始字节和独立来源标识', () => {
  const original = process.send;
  const messages: OutputChunk[] = [];
  process.send = ((message: OutputChunk) => {
    messages.push(message);
    return true;
  }) as NonNullable<typeof process.send>;
  try {
    const raw = Buffer.from('\u001b[32mCLI原样\r\u0000');
    publishAgentOutput('stderr', raw);
    publishExecutionLog('正在校验知识产物');
    assert.equal(messages.length, 2);
    assert.equal(messages[1]!.stream, 'runtime');
    assert.deepEqual(Buffer.from(messages[0]!.data, 'base64'), raw);
    assert.match(
      Buffer.from(messages[1]!.data, 'base64').toString(),
      /\r\n\[运行时 .*Z\] 正在校验知识产物\r\n/,
    );
  } finally {
    if (original) process.send = original;
    else delete process.send;
  }
});
