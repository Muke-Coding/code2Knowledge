/** 执行日志展示格式；仅处理设备runtime通道，CLI原始输出不得经此转换。 */
const runtimeTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * 将设备UTC时间转换为北京时间，统一时间与来源标识；未知格式保留原文。
 * @param raw 一条设备日志的UTF8字节，不为空；不得传入stdout或stderr
 * @returns 展示用UTF8字节，去掉旧格式前置空行，保留正文与末尾换行
 */
export function formatRuntimeLog(raw: Uint8Array): Uint8Array {
  const text = new TextDecoder().decode(raw).replace(/^(?:\r\n)+/, '');
  return new TextEncoder().encode(
    text.replace(/^\[运行时 (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\]/, (prefix, iso) => {
      const time = new Date(iso);
      if (Number.isNaN(time.getTime())) return prefix;
      return `[${runtimeTime.format(time)} +08:00] [运行时]`;
    }),
  );
}
