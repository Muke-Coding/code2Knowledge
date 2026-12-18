/** incremental 同源请求与响应契约。 */
import { request, write } from './http';

/** 已发布知识包对应的仓库检查状态；状态只代表最后一次设备检查。 */
export interface UpdateStatus {
  /** 系统内稳定的知识包标识。 */ packageId: string;
  /** 业务知识包名。 */ name: string;
  /** 检查使用的不可变发布基线。 */ originReleaseId: string;
  /** 正在执行、检查结果或需要全量校准。 */ state:
    | 'DRAFT'
    | 'UNCHECKED'
    | 'CHECKING'
    | 'CHANGED'
    | 'CURRENT'
    | 'CALIBRATE'
    | 'RUNNING'
    | 'FAILED';
  /** 各仓库的变化文件数合计。 */ changedFiles: number;
  /** 最近一次检查时间，未检查为空串。 */ checkedAt: string;
  /** 当前用户有权查看的工单标识，可空。 */ workorderId: string;
  /** 服务端受控诊断信息。 */ message: string;
  /** 是否具有重建历史工单范围的条件。 */ canCalibrate: boolean;
  /** 同仓库且有权限检查的其他系统。 */ relatedSystems?: string[];
}
/** 用户发起的单包操作，按知识包分别提交并标记失败。 */
export interface UpdateRequest {
  /** 所选知识包。 */ packageId: string;
  /** 当前本人设备。 */ deviceId: string;
  /** 设备上的执行器。 */ agentId: string;
  /** 仅检查、增量执行或显式全量校准。 */ mode: 'CHECK' | 'UPDATE' | 'CALIBRATE';
  /** 操作的幂等标识。 */ requestId: string;
}
/** @param value 未验证的 JSON @returns 仅保留非数组对象 @throws {Error} 响应不是对象 */
function updateObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('更新响应无效');
  return value as Record<string, unknown>;
}
/** @param value 单包检查结果 @returns 合法检查状态 @throws {Error} 非法字段或未知状态 */
function updateRow(value: unknown): UpdateStatus {
  const row = updateObject(value);
  if (
    !['packageId', 'name', 'originReleaseId', 'checkedAt', 'workorderId', 'message', 'state'].every(
      (key) => typeof row[key] === 'string',
    ) ||
    !row.packageId ||
    ![
      'DRAFT',
      'UNCHECKED',
      'CHECKING',
      'CHANGED',
      'CURRENT',
      'CALIBRATE',
      'RUNNING',
      'FAILED',
    ].includes(String(row.state)) ||
    !Number.isSafeInteger(row.changedFiles) ||
    typeof row.canCalibrate !== 'boolean' ||
    (row.relatedSystems !== undefined &&
      (!Array.isArray(row.relatedSystems) ||
        !row.relatedSystems.every((name) => typeof name === 'string')))
  )
    throw new Error('知识更新状态无效');
  return value as UpdateStatus;
}
/** @param collectionId 当前系统知识库 @returns 服务端授权的知识包状态列表 @throws {ApiFailure|Error} 身份、授权或契约无效 */
export async function updateStatuses(collectionId: string): Promise<UpdateStatus[]> {
  const rows = await request(`/api/v1/incremental/${encodeURIComponent(collectionId)}/status`);
  if (!Array.isArray(rows)) throw new Error('检查结果无效');
  return rows.map(updateRow);
}
/** @param collectionId 系统知识库 @param input 本次操作参数 @returns 任务受理结果，不等同于发布成功 @throws {ApiFailure|Error} CSRF失效、任务不可派发或响应非法 */
export async function runUpdate(collectionId: string, input: UpdateRequest): Promise<UpdateStatus> {
  return updateRow(
    await write(`/api/v1/incremental/${encodeURIComponent(collectionId)}/run`, 'POST', input),
  );
}
/** 不可变的候选版本变更；不执行正文中的标记。 */
export interface KnowledgeDiff {
  /** 全量、增量或校准。 */ mode: 'FULL' | 'UPDATE' | 'CALIBRATE';
  /** 绑定知识包，非增量可为空。 */ packageId: string;
  /** 与发布基线比较的变更。 */ changes: KnowledgeChange[];
}
/** 单文件差异；旧值和新值均使用服务端授权的可读投影。 */
export interface KnowledgeChange {
  /** 相对于知识包根目录的路径。 */ path: string;
  /** 变更类型。 */ action: 'ADD' | 'UPDATE' | 'DELETE';
  /** 旧内容，新增时为空。 */ before: string;
  /** 新内容，删除时为空。 */ after: string;
}
/** @param candidateId 当前候选标识 @param reviewId 审核入口必须传受派审核标识 @returns 经鉴权的差异 @throws {ApiFailure|Error} 失权、版本不符或契约损坏 */
export async function knowledgeDiff(
  candidateId: string,
  reviewId?: string,
): Promise<KnowledgeDiff> {
  const row = updateObject(
    await request(
      `/api/v1/incremental/diff/${encodeURIComponent(candidateId)}${reviewId ? `?reviewId=${encodeURIComponent(reviewId)}` : ''}`,
    ),
  );
  if (
    !['FULL', 'UPDATE', 'CALIBRATE'].includes(String(row.mode)) ||
    typeof row.packageId !== 'string' ||
    !Array.isArray(row.changes) ||
    row.changes.some((value) => {
      const change = updateObject(value);
      return (
        !['ADD', 'UPDATE', 'DELETE'].includes(String(change.action)) ||
        !['path', 'before', 'after'].every((key) => typeof change[key] === 'string')
      );
    })
  )
    throw new Error('知识差异格式不正确');
  return row as unknown as KnowledgeDiff;
}
/** 更新策略写入字段，密钥只发送用户本次输入的值。 */
export interface UpdatePolicyInput {
  /** 手动、每日或 GitLab 推送。 */ trigger: 'MANUAL' | 'DAILY' | 'WEBHOOK';
  /** 更新时只标记、建草稿或执行。 */ action: 'NOTIFY' | 'DRAFT' | 'RUN';
  /** 北京时间 HH:mm。 */ time: string;
  /** 由策略所有者明确指定的设备。 */ deviceId: string;
  /** 设备 CLI。 */ agentId: string;
  /** 并发版本，保存时必须匹配。 */ revision: number;
  /** GitLab Webhook 密钥，留空不更换。 */ secret?: string;
}
/** 展示的策略不应包含密钥。 */
export interface UpdatePolicy extends Omit<UpdatePolicyInput, 'secret'> {
  /** 是否配置 Webhook 密钥。 */ configured: boolean;
  /** 服务端最近状态。 */ state: string;
}
/** @param systemId 管理中的系统 @param input 省略时读取，传入时使用当前CSRF保存 @returns 公开策略状态 @throws {ApiFailure|Error} 权限、并发冲突、配置或响应错误 */
export async function knowledgeUpdatePolicy(
  systemId: string,
  input?: UpdatePolicyInput,
): Promise<UpdatePolicy> {
  const path = `/api/v1/knowledge/update-policy/${encodeURIComponent(systemId)}`;
  const row = updateObject(input ? await write(path, 'PUT', input) : await request(path));
  if (
    !['MANUAL', 'DAILY', 'WEBHOOK'].includes(String(row.trigger)) ||
    !['NOTIFY', 'DRAFT', 'RUN'].includes(String(row.action)) ||
    !['time', 'deviceId', 'agentId', 'state'].every((key) => typeof row[key] === 'string') ||
    typeof row.configured !== 'boolean' ||
    !Number.isSafeInteger(row.revision) ||
    'secret' in row
  )
    throw new Error('更新策略格式不正确');
  return row as unknown as UpdatePolicy;
}
