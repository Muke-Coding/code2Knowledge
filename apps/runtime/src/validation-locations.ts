/** 资产契约的可公开定位；只投影白名单相对文件和固定约束，不传模型字段值、正文或异常原文。 */
/** 可持久化的契约错误位置，同类错误按文件合并。 */
export interface ValidationLocation {
  /** 知识资产相对路径，禁止绝对路径及父目录。 */
  file: string;
  /** 固定约束说明，不包含模型生成内容。 */
  constraint: string;
  /** 同文件同约束的错误条数。 */
  count: number;
}
/** 固定内核约束投影；未知约束降为格式检查，不猜测业务内容。 */
const constraints = [
  'entry_points 引用了不存在的节点或能力',
  '映射证据与代码节点没有对应路径',
  '映射引用无效图谱节点',
  '悬空证据引用',
  '图谱关系引用不存在的节点',
  '能力入口没有对应代码证据',
  '证据区间未完整读取',
  '证据行号超出原文件',
  '映射引用不存在的业务 ID',
  '悬空业务引用',
  '悬空 claim_refs',
  '正文引用不存在的业务 ID',
  '代码节点缺少整理后的证据',
  '业务资产格式或字段约束不符',
];
/** @param file 待检资产定位 @returns 是否为受控目录中的普通知识文件路径，不接受父目录或超长路径 */
function validFile(file: string): boolean {
  return (
    file.length <= 512 &&
    /^(?:domains\/(?:capabilities|claims|concepts|flows|glossary|rules)\.yaml|domains\/(?:overview|flows|pitfalls)\.md|graph\/curated\/[a-z0-9][a-z0-9-]{0,79}\.graph\.yaml|mappings\/[a-z0-9][a-z0-9-]{0,79}\.mapping\.yaml|ontology\/(?:types\.yaml|relation-types\.yaml|concept-types\.yaml|schema\.md|node-types\.yaml)|rules\/(?:maintenance\.yaml|validation-rules\.yaml|sync-rules\.md))$/.test(
      file,
    ) &&
    !file.split('/').some((part) => !part || part === '.' || part === '..')
  );
}
/** @param issues 内核异常原文，只在本任务内处理 @returns 按文件及固定约束聚合的位置，不保留原始错误文本 */
export function contractLocations(issues: string[]): ValidationLocation[] {
  const grouped = new Map<string, ValidationLocation>();
  for (const issue of issues) {
    const file = /^(.*?\.(?:md|ya?ml))(?:#|[.：:]|\s)/.exec(issue)?.[1];
    if (!file || !validFile(file)) continue;
    const constraint =
      constraints.find((value) => issue.includes(value)) ?? constraints[constraints.length - 1]!;
    const key = file + '\n' + constraint;
    const existing = grouped.get(key);
    if (existing) existing.count++;
    else grouped.set(key, { file, constraint, count: 1 });
  }
  return [...grouped.values()].slice(0, 128);
}
/** @param value 不可信诊断字段 @returns 是否完全符合脱敏定位契约，拒绝额外字段和未知约束 */
export function isValidationLocations(value: unknown): value is ValidationLocation[] {
  return (
    Array.isArray(value) &&
    value.length <= 128 &&
    value.every((item: unknown) => {
      if (!item || typeof item !== 'object') return false;
      const record = item as Record<string, unknown>;
      return (
        Object.keys(record).sort().join() === 'constraint,count,file' &&
        typeof record.file === 'string' &&
        validFile(record.file) &&
        typeof record.constraint === 'string' &&
        constraints.includes(record.constraint) &&
        Number.isSafeInteger(record.count) &&
        Number(record.count) > 0
      );
    })
  );
}
