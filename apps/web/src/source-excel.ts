/** 仓库批量新增的Excel契约；仅解析元数据，系统授权、地址合法性及整批事务仍由服务端核验。 */
import type { SourceInput } from './api';

/** 模板首行字段及顺序；空类型、状态分别按代码仓库、启用处理，系统ID为空时使用当前系统。 */
export const sourceExcelHeaders = ['仓库名称', '类型', '地址或路径', '分支', '状态', '关联系统ID'];

/**
 * @param file 用户选择的xlsx文件，仅在浏览器解压元数据，不向平台上传工作簿
 * @param systemId 当前系统UUID，省略时使用表内明确关联
 * @returns 已拒绝公式单元格并完成逐行校验的来源定义
 * @throws {Error} 文件损坏、包含公式或字段无效时拒绝整批；不回显地址
 */
export async function readSourceWorkbook(file: File, systemId?: string): Promise<SourceInput[]> {
  const [{ unzipSync, strFromU8 }, { readSheet }] = await Promise.all([
    import('fflate'),
    import('read-excel-file/browser'),
  ]);
  let rows: unknown[][];
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
      filter: (entry) => /^xl\/worksheets\/[^/]+\.xml$/.test(entry.name),
    });
  } catch {
    throw new Error('Excel文件无法读取，请使用下载的模板重新填写。');
  }
  // Excel公式的缓存结果可能为空或过期；拒绝全部工作表的公式，避免将公式误判为空值后套用默认系统和状态。
  for (const content of Object.values(entries)) {
    const xml = new DOMParser().parseFromString(strFromU8(content), 'application/xml');
    if (xml.getElementsByTagName('parsererror').length)
      throw new Error('Excel工作表损坏，请重新填写模板。');
    if (xml.getElementsByTagNameNS('*', 'f').length)
      throw new Error('Excel包含公式，请将公式粘贴为文本值后重新上传。');
  }
  try {
    rows = await readSheet(file, 1);
  } catch {
    throw new Error('Excel文件无法读取，请使用下载的模板重新填写。');
  }
  return parseSourceRows(rows, systemId);
}

/**
 * @param rows 首个工作表的单元格矩阵，包含表头；不执行公式
 * @param systemId 当前系统UUID，省略时每行必须填写系统ID
 * @returns 可明确提交的完整来源定义，保持工作表顺序
 * @throws {Error} 表头、字段类型、必填值、行数或重复地址错误时，指出工作表行号
 */
export function parseSourceRows(rows: unknown[][], systemId?: string): SourceInput[] {
  const header = rows[0];
  if (
    !header ||
    header.length !== sourceExcelHeaders.length ||
    header.some((cell, index) => cell !== sourceExcelHeaders[index])
  )
    throw new Error('表头不匹配，请下载模板后填写，勿修改列名和顺序。');
  const items: SourceInput[] = [];
  const seen = new Set<string>();
  for (let index = 1; index < rows.length; index++) {
    const row = rows[index] ?? [];
    if (row.every((cell) => cell === null || cell === undefined || cell === '')) continue;
    const prefix = `第 ${index + 1} 行：`;
    if (row.length > header.length || row.some((cell) => cell != null && typeof cell !== 'string'))
      throw new Error(prefix + '请按模板填写文本，不使用公式、日期或数值单元格。');
    const [name = '', type = '', locator = '', branch = '', status = '', systems = ''] = row.map(
      (cell) => String(cell ?? '').trim(),
    );
    if (!name || name.length > 120) throw new Error(prefix + '仓库名称须为1至120个字符。');
    if (!locator || locator.length > 1000 || locator.startsWith('='))
      throw new Error(prefix + '请填写有效地址或路径（最多1000个字符）。');
    if (type && !['代码仓库', '运行时资料'].includes(type))
      throw new Error(prefix + '类型只能填写代码仓库或运行时资料。');
    const kind = type === '运行时资料' ? 'DOCUMENT' : 'REPOSITORY';
    if (
      kind === 'REPOSITORY' &&
      !/^git@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9_./-]+$/.test(locator)
    ) {
      let address: URL;
      try {
        address = new URL(locator);
      } catch {
        throw new Error(prefix + '请填写有效Git地址。');
      }
      if (
        address.password ||
        (address.username && !(address.protocol === 'ssh:' && address.username === 'git')) ||
        address.search ||
        address.hash
      )
        throw new Error(prefix + 'Git地址不能包含账号密码、查询参数或片段。');
      if (
        !['https:', 'ssh:'].includes(address.protocol) &&
        !(address.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(address.hostname))
      )
        throw new Error(prefix + '请使用HTTPS、SSH或回环HTTP的Git地址。');
    }
    if (kind === 'REPOSITORY' && !branch) throw new Error(prefix + '代码仓库必须填写分支。');
    if (kind === 'DOCUMENT' && branch) throw new Error(prefix + '运行时资料不填写分支。');
    if (status && !['启用', '停用'].includes(status))
      throw new Error(prefix + '状态只能填写启用或停用。');
    const systemIds = systems
      ? systems.split(/[,，]/).map((value) => value.trim())
      : systemId
        ? [systemId]
        : [];
    if (
      !systemIds.length ||
      systemIds.length > 100 ||
      systemIds.some((value) => !value) ||
      new Set(systemIds).size !== systemIds.length
    )
      throw new Error(prefix + '请填写1至100个不重复的关联系统ID，以逗号分隔。');
    const key = `${kind}|${locator}`;
    if (seen.has(key)) throw new Error(prefix + '地址或路径在文件中重复。');
    seen.add(key);
    items.push({ name, kind, locator, branch, enabled: status !== '停用', systemIds, revision: 0 });
  }
  if (!items.length || items.length > 500) throw new Error('请填写1至500条仓库或资料记录。');
  return items;
}

/** @returns 下载不含真实业务数据的Excel模板，填写规则置于第二个工作表 @throws {Error} 浏览器下载或工作簿生成失败 */
export async function downloadSourceTemplate(): Promise<void> {
  const { default: write } = await import('write-excel-file/browser');
  await write([
    {
      sheet: '仓库',
      data: [sourceExcelHeaders.map((value) => ({ value, fontWeight: 'bold' as const }))],
      columns: [
        { width: 24 },
        { width: 18 },
        { width: 65 },
        { width: 22 },
        { width: 12 },
        { width: 42 },
      ],
    },
    {
      sheet: '填写说明',
      data: [
        ['字段', '规则'],
        ['仓库名称', '必填，最多120字符。'],
        ['类型', '代码仓库或运行时资料；留空为代码仓库。'],
        ['地址或路径', '代码仓库填写无凭证Git地址；资料填写运行时相对路径。不要填写账号或密钥。'],
        ['分支', '代码仓库必填，如main；运行时资料留空。'],
        ['状态', '启用或停用；留空为启用。'],
        [
          '关联系统ID',
          '在系统内新增时可留空，自动关联当前系统；需要其他系统时填UUID，多个用逗号分隔。',
        ],
        [
          '提交规则',
          '首个工作表填写1至500条；文件最多1MiB。校验预览后点击新增；同配置复用，冲突整批取消。',
        ],
      ],
      columns: [{ width: 20 }, { width: 100 }],
    },
  ]).toFile('仓库批量新增模板.xlsx');
}
