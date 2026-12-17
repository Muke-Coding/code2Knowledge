/** 将设备事件按实际到达顺序组织成阶段和连续操作，不参与任务状态判定。 */
import type { ExecutionLogItem as Item } from './execution-log-reader';
export const stages = [
  '执行环境检查',
  '准备代码与资料',
  '生成分析原料',
  '知识逆向分析',
  '校验知识成果',
  '上传知识成果',
];
/** @param i 已授权记录 @returns 去掉重复时间前缀的标题 */
export function title(i: Item) {
  return i.kind === 'runtime' ? i.title.replace(/^\[.*?\] \[运行时\]\s*/, '') : i.title;
}
/** @param items 有序记录 @returns 有真实事件的阶段，重入时保留新段 */
export function timeline(items: Item[]) {
  const parts: {
    /** 阶段索引。 */ index: number;
    /** 稳定阶段标识。 */ id: string;
    /** 当前阶段事件。 */ entries: Item[];
  }[] = [];
  for (const item of items) {
    const last = parts.at(-1);
    let index = last?.index ?? 3;
    if (item.kind === 'runtime') {
      const n = [
        /^设备已领取任务/,
        /^(正在拉取|来源已就绪)/,
        /^(正在准备授权|原料已生成)/,
        /^正在调用所选CLI/,
        /^正在校验知识/,
        /^候选知识包已生成/,
      ].findIndex((x) => x.test(title(item)));
      index = n < 0 ? (last?.index ?? 0) : n;
    } else if (item.kind === 'tool' || item.kind === 'message' || item.kind === 'thinking')
      index = 3;
    if (last?.index === index) last.entries.push(item);
    else parts.push({ index, id: 'stage-' + item.id, entries: [item] });
  }
  return parts;
}
/** @param ms 毫秒 @returns 紧凑时长 */
export function duration(ms: number) {
  const s = Math.floor(ms / 1000);
  return ms < 0
    ? ''
    : s < 60
      ? `${Math.floor(ms / 100) / 10}s`
      : `${Math.floor(s / 60)}m ${s % 60}s`;
}
/** @param at 事件毫秒 @returns 北京时间及日期 */
export function stamp(at?: number) {
  return at ? new Date(at + 28800000).toISOString().slice(0, 19).replace('T', ' ') : '';
}
/** @param item 工具事件 @returns 分类名称或原始工具名称 */
export function category(item: Item) {
  return (
    (
      {
        Read: '读取文件',
        Bash: '执行命令',
        Write: '写入文件',
        Grep: '搜索内容',
        Shell: '执行命令',
      } as Record<string, string>
    )[item.title] ?? item.title
  );
}
/** @param item 可见语义记录 @returns 搜索与导出的文本，不附带原始协议 */
export function record(item: Item) {
  return [
    stamp(item.at),
    title(item),
    item.input,
    item.state === 'error'
      ? '失败'
      : item.state === 'done'
        ? '已完成'
        : item.state === 'running'
          ? '进行中'
          : '',
    item.body,
    item.tokens === undefined ? '' : `Token ${item.tokens}`,
  ]
    .filter(Boolean)
    .join(' ');
}
