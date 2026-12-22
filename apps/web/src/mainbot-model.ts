/** Mainbot 展示投影；只解释已校验的业务对象，不执行工具、推断权限或修改确认参数。 */
import type { MainbotMessage } from '@c2k/contracts';

/** 固定工具的中文动作；未知工具保留名称供追溯，不授予调用能力。 */
export const mainbotToolNames: Record<string, string> = {
  read_uploaded_attachment: '读取附件',
  list_systems: '系统',
  list_repositories: '仓库',
  get_system_overview: '系统概况',
  list_devices: '可用设备',
  inspect_repository: '检查仓库',
  search_repository: '搜索仓库',
  read_repository_file: '阅读仓库文件',
  list_workorders: '逆向工单',
  get_workorder: '工单详情',
  get_execution_status: '执行状态',
  get_execution_logs: '执行日志',
  list_artifacts: '知识成果',
  read_artifact: '成果文件',
  get_review_status: '审核状态',
  get_publish_status: '发布状态',
  search_knowledge: '知识检索',
  get_knowledge: '知识正文',
  get_business_flow: '业务流程',
  trace_implementation: '代码追溯',
  create_workorders: '创建工单草稿',
  start_workorder: '开始逆向',
  cancel_execution: '取消执行',
  retry_execution: '重试执行',
  submit_review: '提交审核',
  list_knowledge_updates: '知识更新状态',
  check_knowledge_updates: '检查知识更新',
  update_knowledge: '创建增量工单',
  publish_knowledge: '发布知识',
};

/** 固定业务字段的可读标签；确认单保留未知字段原名，不能悄悄隐藏参数。 */
export const mainbotFieldNames: Record<string, string> = {
  id: '标识',
  name: '名称',
  title: '标题',
  description: '说明',
  scope: '分析目标',
  product: '产品标识',
  domain: '业务域标识',
  systemId: '所属系统',
  deviceId: '执行设备',
  agentId: '执行 CLI',
  state: '状态',
  status: '状态',
  message: '消息',
  error: '失败原因',
  definition: '工单配置',
  sources: '仓库与资料',
  workorders: '拟建工单',
  items: '记录',
  documentsChoice: '资料选择',
  sourceId: '仓库标识',
  sourceName: '仓库',
  alias: '材料标识',
  branch: '分支',
  revision: '配置版本',
  path: '文件路径',
  paths: '路径范围',
  pathsJson: '路径范围',
  excludePaths: '排除路径',
  includePaths: '包含路径',
  ref: '分支或版本',
  kind: '类型',
  workorderId: '工单',
  taskId: '执行记录',
  candidateId: '成果版本',
  reviewerId: '审核人',
  reviewId: '审核记录',
  collectionId: '知识库',
  releaseId: '发布版本',
  packageId: '知识包',
  originReleaseId: '基准版本',
  changedFiles: '变更文件',
  checkedAt: '检查时间',
  canCalibrate: '可全量校准',
  updateMode: '更新方式',
  packageName: '知识包名称',
  comment: '审核依据',
  method: '审核方式',
  summary: '摘要',
  content: '正文',
  body: '正文',
  key: '知识标识',
  knowledgeId: '知识条目',
  entryKey: '知识标识',
  createdAt: '创建时间',
  updatedAt: '更新时间',
  decidedAt: '审核时间',
  publishedAt: '发布时间',
  currentTaskId: '当前执行记录',
  executionIds: '执行历史',
  publicationState: '发布状态',
  reviewState: '审核状态',
  query: '检索内容',
  total: '总数',
  page: '页码',
  pageSize: '每页条数',
  nextPage: '下一页',
  release: '发布版本',
  candidate: '成果',
  report: '校验报告',
  assets: '文件',
  sha256: '文件摘要',
  digest: '版本摘要',
  bytes: '字节数',
  archiveBytes: '包大小',
  version: '版本',
  os: '操作系统',
  arch: '架构',
  lastSeen: '最近在线',
  url: '仓库地址',
  repositoryUrl: '仓库地址',
  requestId: '资料选择记录',
  result: '执行结果',
  results: '结果',
  evidence: '证据',
  references: '引用',
  citations: '知识引用',
  nodes: '代码节点',
  sourceRevision: '仓库配置版本',
  commitId: '提交版本',
  commit: '提交版本',
};

/** 业务状态的中文投影；不把工具成功等同于工单成功。 */
export const mainbotStateNames: Record<string, string> = {
  UNCHECKED: '待检查',
  CHECKING: '检查中',
  CHANGED: '有更新',
  CURRENT: '已是最新',
  CALIBRATE: '需校准',
  UPDATE: '增量',
  FULL: '全量',
  CHECK: '检查',
  IDLE: '已就绪',
  QUEUED: '等待设备',
  RUNNING: '处理中',
  FAILED: '失败',
  CANCELLED: '已停止',
  PENDING: '待确认',
  SUCCEEDED: '已完成',
  REJECTED: '已拒绝',
  COMPLETED: '已完成',
  DRAFT: '草稿',
  CONFIRMED: '审核通过',
  UNSUBMITTED: '未提交',
  NONE: '无',
  ONLINE: '在线',
  OFFLINE: '离线',
  REVOKED: '已撤销',
  INCLUDE: '包含资料',
  SELF: '本人审核',
  ASSIGNED: '指定审核人',
  PUBLISHED: '已发布',
  BUILDING: '构建中',
  GIT: '代码仓库',
  DOCUMENT: '资料',
  DONE: '已完成',
};

/** @param value 不可信工具 JSON 内容 @returns 普通对象；数组、null 和无效 JSON 返回 null，不执行任何内容 */
export function mainbotObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** @param content 工具消息正文 @returns 已解析的业务投影；无效正文作为普通消息，不产生业务面板 */
export function mainbotToolData(content: string): Record<string, unknown> | null {
  try {
    const value = mainbotObject(JSON.parse(content));
    if (!value) return null;
    return mainbotObject(value.data) ?? value;
  } catch {
    return null;
  }
}

/** 连续的文字增量合并为一个阅读块，源消息仍保留在平台用于追溯。 */
export interface MainbotDisplayMessage extends MainbotMessage {
  /** 同一回复段已完成工具的折叠明细，仅用于阅读展示。 */
  activity?: MainbotDisplayMessage[];
  /** 归属于当前回复的思考与工具动态，显示在正文之前。 */
  prelude?: MainbotDisplayMessage[];
  /** 同一用户轮次内的后续回复段，不重复显示机器人头像及名称。 */
  continuation?: boolean;
}

/** @param messages 平台按接收顺序返回的当前会话消息 @returns 同一回复段分别合并思考和正文后的可读消息；同轮同工具调用使用最新显式状态；不根据会话结束推断成功 */
export function mainbotDisplayMessages(messages: MainbotMessage[]): MainbotDisplayMessage[] {
  const result: MainbotDisplayMessage[] = [];
  const tools = new Map<string, MainbotDisplayMessage>();
  const seen = new Set<string>();
  for (const message of messages) {
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    // 旧运行时曾把握手提示投影为正文；只过滤该固定提示，不去重模型的合法文字增量。
    if (
      message.role === 'assistant' &&
      message.kind === 'message' &&
      message.content === 'ACP 会话已就绪'
    )
      continue;
    if (message.role === 'user') tools.clear();
    if (message.kind === 'tool' && message.toolCallId) {
      const existing = tools.get(message.toolCallId);
      if (existing) {
        if (message.content) existing.content = message.content;
        if (message.toolName) existing.toolName = message.toolName;
        existing.state = message.state;
        continue;
      }
      const entry = { ...message };
      tools.set(message.toolCallId, entry);
      result.push(entry);
      continue;
    }
    // 同一段回复可能交错收到思考和正文。把思考折叠在正文前，正文保持连续的 Markdown；不跨工具、错误或用户消息。
    const last = result.at(-1);
    const beforeAnswer =
      message.role === 'assistant' &&
      message.kind === 'thinking' &&
      last?.role === 'assistant' &&
      last.kind === 'message';
    const previous = beforeAnswer ? result.at(-2) : last;
    if (
      previous &&
      message.role === 'assistant' &&
      previous.role === message.role &&
      previous.kind === message.kind &&
      ['message', 'thinking'].includes(message.kind)
    ) {
      previous.content += message.content;
      previous.state = message.state;
    } else if (beforeAnswer) result.splice(-1, 0, { ...message });
    else result.push({ ...message });
  }
  let assistantStarted = false;
  for (const message of result) {
    if (message.role === 'user') assistantStarted = false;
    else if (message.role === 'assistant' && ['message', 'error'].includes(message.kind)) {
      message.continuation = assistantStarted;
      assistantStarted = true;
    }
  }
  return result;
}

/** @param messages 已去重并合并工具终态的消息 @returns 按用户轮次组织的执行动态和连续正文；确认单、错误及附件保留独立边界，不修改持久化事件。 */
export function mainbotReadingMessages(messages: MainbotDisplayMessage[]): MainbotDisplayMessage[] {
  const result: MainbotDisplayMessage[] = [];
  let segment: MainbotDisplayMessage[] = [];
  function flush() {
    if (!segment.length) return;
    const text: MainbotDisplayMessage[] = [];
    const completed: MainbotDisplayMessage[] = [];
    const prelude: MainbotDisplayMessage[] = [];
    for (const message of segment) {
      if (message.kind === 'message') text.push(message);
      else if (message.kind === 'tool' && message.state === 'done') completed.push(message);
      else prelude.push(message);
    }
    if (completed.length) prelude.push({ ...completed[0]!, activity: completed });
    result.push({
      ...(text[0] ?? segment[0]!),
      role: 'assistant',
      kind: 'message',
      content: text.map((m) => m.content).join(''),
      state: (text.at(-1) ?? segment.at(-1))!.state,
      prelude,
    });
    segment = [];
  }
  for (const message of messages) {
    const confirmation = message.kind === 'tool' && mainbotToolData(message.content)?.actionId;
    const supported =
      message.kind === 'tool' ||
      (message.role === 'assistant' && ['message', 'thinking'].includes(message.kind));
    if (!supported || message.role === 'user' || confirmation || message.attachments?.length) {
      flush();
      result.push(message);
    } else segment.push(message);
  }
  flush();
  return result;
}

/** @param value 平台 ISO 时间或空字符串 @returns 浏览器本地时区的可读时间，非法输入返回占位 */
export function mainbotTime(value: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : '—';
}
