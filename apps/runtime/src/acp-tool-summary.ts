/** ACP工具参数的展示投影；仅提取任务四工具的定位字段，不上传正文或供应商扩展。 */

/** 仅供执行日志展示的工具摘要，不包含可执行参数或完整正文。 */
export interface ToolSummary {
  /** 已识别工具的中文名称；未知工具不提供。 */
  title?: string;
  /** 路径、搜索词与分页定位；未观察到参数时不提供。 */
  input?: string;
}

/** @param value ACP未受信参数；空值、数组及原始值视为无参数 @returns 普通参数对象 */
function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** @param name 已观察到的完整供应商工具名称 @returns 本任务工具标识；外来或未知工具返回undefined */
function toolName(name: string): string | undefined {
  return name.match(
    /^(?:c2k_knowledge: |mcp\.c2k_knowledge\.|mcp__c2k_knowledge__)(list_files|read_file|search_files|write_asset|write_object|read_asset|check_assets)$/,
  )?.[1];
}

/**
 * @param name 已观察的完整供应商工具名称
 * @param raw 初始参数或增量对象，允许空值；Codex封套只接受本任务服务器与对应工具
 * @returns 按具体工具提取的定位字段；不包含写入正文、认证信息或未知字段，仅用于生成可读摘要
 */
function toolParameters(name: string, raw: unknown): Record<string, string | number> {
  const tool = toolName(name);
  const fields: Record<string, readonly string[]> = {
    list_files: ['prefix', 'offset'],
    read_file: ['path', 'startLine', 'lineCount'],
    search_files: ['query', 'prefix', 'offset'],
    write_asset: ['path'],
    write_object: ['path'],
    read_asset: ['path'],
    check_assets: [],
  };
  if (!tool) return {};
  const envelope = object(raw);
  if ('server' in envelope && (envelope.server !== 'c2k_knowledge' || envelope.tool !== tool))
    return {};
  const args = envelope.server === 'c2k_knowledge' ? object(envelope.arguments) : envelope;
  const result: Record<string, string | number> = {};
  for (const key of fields[tool]!) {
    const value = args[key];
    // 单字段展示截断只控制标题长度；原始参数仍由设备诊断保留，不限制工具执行。
    if (['path', 'prefix', 'query'].includes(key) && typeof value === 'string')
      result[key] = value.replace(/[\r\n\t]/g, ' ').slice(0, 600);
    if (
      ['offset', 'startLine', 'lineCount'].includes(key) &&
      typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0
    )
      result[key] = value;
  }
  return result;
}

/**
 * @param name ACP起始事件的完整工具名称，不为空；未知工具不投影参数
 * @param raw 初始参数或已归并定位字段；兼容Codex封套与Claude直接参数，允许空值
 * @returns 中文名称及可选定位摘要；缺少参数时不覆盖先前摘要，禁止复制写入正文
 */
export function toolSummary(name: string, raw: unknown): ToolSummary {
  const names: Record<string, string> = {
    list_files: '列出文件',
    read_file: '读取文件',
    search_files: '搜索内容',
    write_asset: '写入产物',
    write_object: '维护业务对象',
    read_asset: '读取知识资产',
    check_assets: '校验知识资产',
  };
  const tool = toolName(name);
  if (!tool) return {};
  const args = toolParameters(name, raw);
  const parts: string[] = [];
  for (const key of ['path', 'prefix', 'query']) {
    if (typeof args[key] === 'string') parts.push(args[key]);
  }
  for (const [key, label] of [
    ['offset', '偏移'],
    ['startLine', '起始行'],
    ['lineCount', '行数'],
  ] as const) {
    if (typeof args[key] === 'number') parts.push(`${label} ${args[key]}`);
  }
  return { title: names[tool]!, ...(parts.length ? { input: parts.join(' · ') } : {}) };
}
