/** tasks 同源请求与响应契约。 */
import { ApiFailure, request, write } from './http';
import { parsePlatform } from '@c2k/contracts';

/** 来源预检创建输入；幂等键由页面为一次创建生成，网络重试保留相同值。 */
export interface TaskInput {
  /** 任务名称，1至120字符。 */
  name: string;
  /** 当前逐项授权仓库来源UUID。 */
  sourceId: string;
  /** 确认的来源配置版本。 */
  sourceRevision: number;
  /** 本人私有设备UUID。 */
  deviceId: string;
  /** 本次创建幂等UUID。 */
  requestId: string;
}
/** @param page 从1开始的页码 @param keyword 可选搜索词，省略或空串搜索全部当前授权记录；最多120字符 @returns 本人任务分页，无他人数量 @throws {ApiFailure} 身份或契约失败 */
export async function listTasks(page: number, keyword = '') {
  return parsePlatform(
    'TaskPage',
    await request(`/api/v1/tasks?page=${page}&keyword=${encodeURIComponent(keyword)}`),
  );
}
/** @param input 已确认来源/设备和幂等键 @returns 新任务或原同请求任务 @throws {ApiFailure} 无范围、版本或幂等冲突拒绝，不自动新建 */
export async function createTask(input: TaskInput) {
  return parsePlatform('Task', await write('/api/v1/tasks', 'POST', input));
}
/** @param id 本人任务UUID @returns 当前状态 @throws {ApiFailure} 他人或不存在404 */
export async function getTask(id: string) {
  return parsePlatform('Task', await request(`/api/v1/tasks/${encodeURIComponent(id)}`));
}
/** @param id 本人任务UUID @returns 所有尝试，新尝试在前 @throws {Error} 契约或权限失败 */
export async function taskAttempts(id: string) {
  const values = await request(`/api/v1/tasks/${encodeURIComponent(id)}/attempts`);
  if (!Array.isArray(values)) throw new Error('尝试列表不合法');
  return values.map((value) => parsePlatform('Task', value));
}
/** @param id 本人任务UUID @param revision 当前控制版本 @param retry true重试false取消 @returns 最新状态 @throws {ApiFailure} 旧版本或不允许状态409，不能覆盖 */
export async function controlTask(id: string, revision: number, retry: boolean) {
  return parsePlatform(
    'Task',
    await write(`/api/v1/tasks/${encodeURIComponent(id)}/${retry ? 'retry' : 'cancel'}`, 'POST', {
      revision,
    }),
  );
}

/** 多来源逆向创建输入；Web不收集模型端点或凭证，资料选择必须显式提交。 */
export interface AnalysisInput {
  /** 本次固定执行CLI；省略仅兼容历史Claude请求，不包含模型设置。 */
  agentId?: string;
  /** 用户任务名称。 */
  name: string;
  /** 产品稳定slug。 */
  product: string;
  /** 业务域稳定slug。 */
  domain: string;
  /** 明确业务范围，1至2000字符。 */
  scope: string;
  /** INCLUDE必须选资料，NONE不得含资料。 */
  documentsChoice: 'INCLUDE' | 'NONE';
  /** 全部代码/资料来源及本次稳定别名，最多16项。 */
  sources: AnalysisSourceInput[];
  /** 本人私有设备UUID。 */
  deviceId: string;
  /** 创建幂等UUID。 */
  requestId: string;
}
/** 单个已授权来源选择；允许本次分支/路径范围，不提交本机目录。 */
export interface AnalysisSourceInput {
  /** 来源UUID。 */
  sourceId: string;
  /** 本次确认配置版本。 */
  revision: number;
  /** 本次唯一材料标识。 */
  alias: string;
  /** 本次分支，省略或空串沿用来源默认。 */
  branch?: string | null;
  /** 仓库内精确路径，省略或空数组全仓库；设备资料目录选择为空数组。 */
  paths?: string[] | null;
  /** 资料来源的设备目录选择UUID；代码或旧资料省略。 */
  directorySelectionId?: string | null;
}
/** @param page 从1开始 @param keyword 可选搜索词，省略或空串搜索全部当前授权记录；最多120字符 @param systemId 可选可读系统UUID，省略不筛选且不继承来源权 @param state 可选精确尝试状态，空串不过滤 @returns 本人逆向任务分页 @throws {ApiFailure} 身份或响应契约不合法 */
export async function listAnalyses(page: number, keyword = '', systemId = '', state = '') {
  return parsePlatform(
    'AnalysisPage',
    await request(
      `/api/v1/analyses?page=${page}&keyword=${encodeURIComponent(keyword)}&systemId=${encodeURIComponent(systemId)}&state=${encodeURIComponent(state)}`,
    ),
  );
}
/** @param input 全部明确业务输入，不含模型配置 @returns 新任务或同幂等原任务 @throws {ApiFailure} 无权限/来源变化/参数或幂等冲突 */
export async function createAnalysis(input: AnalysisInput) {
  return parsePlatform('AnalysisTask', await write('/api/v1/analyses', 'POST', input));
}
/** @param id 本人任务UUID @returns 当前固定范围与尝试 @throws {ApiFailure} 不存在/非本人404 */
export async function getAnalysis(id: string) {
  return parsePlatform('AnalysisTask', await request(`/api/v1/analyses/${encodeURIComponent(id)}`));
}
/** @param id 本人任务UUID @param revision 控制版本 @param retry true手动重试false取消 @returns 最新任务 @throws {ApiFailure} 版本冲突/授权失效/终态不能修改 */
export async function controlAnalysis(id: string, revision: number, retry: boolean) {
  return parsePlatform(
    'AnalysisTask',
    await write(
      `/api/v1/analyses/${encodeURIComponent(id)}/${retry ? 'retry' : 'cancel'}`,
      'POST',
      { revision },
    ),
  );
}

/** 创建就绪检查的明确范围，不包含模型配置。 */
export interface ReadinessInput {
  /** 本次固定执行CLI；省略仅兼容历史Claude请求，不包含模型设置。 */
  agentId?: string;
  /** 当前本人设备UUID。 */
  deviceId: string;
  /** 明确INCLUDE或NONE，未选择不提交。 */
  documentsChoice: string;
  /** 当前来源标识、配置版本和唯一别名。 */
  sources: AnalysisInput['sources'];
}
/** @param input 本人设备、显式资料选择与来源版本 @returns 120秒建议性检查，不创建任务 @throws {ApiFailure} 无权、版本变化或已有检查 */
export async function createReadiness(input: ReadinessInput) {
  return parsePlatform('Readiness', await write('/api/v1/readiness', 'POST', input));
}
/** @param id 本人检查UUID @returns 重新核验当前授权的短期状态 @throws {ApiFailure} 来源撤权或配置变化时拒绝 */
export async function getReadiness(id: string) {
  return parsePlatform('Readiness', await request(`/api/v1/readiness/${encodeURIComponent(id)}`));
}

/** @param id 当前本人逆向任务UUID @param after 已读片段序号，默认0 @param attemptId 可选历史尝试UUID，省略读取当前尝试 @returns 指定尝试最多200个Agent输出片段，按设备序号递增 @throws {ApiFailure} 当前动作、来源授权或响应结构无效，不保留旧事件 */
export async function executionEvents(id: string, after = 0, attemptId?: string) {
  const rows = await request(
    `/api/v1/analyses/${encodeURIComponent(id)}/events?after=${after}${attemptId ? `&attemptId=${encodeURIComponent(attemptId)}` : ''}`,
  );
  if (!Array.isArray(rows) || rows.length > 200) throw new ApiFailure(0, '执行事件响应无效');
  return rows.map((row) => parsePlatform('ExecutionEvent', row));
}
