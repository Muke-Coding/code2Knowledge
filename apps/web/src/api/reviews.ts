/** reviews 同源请求与响应契约。 */
import { request, write } from './http';
import { parsePlatform } from '@c2k/contracts';

/** @param candidateId 本人候选 @param keyword 审核人姓名搜索 @param page 起始1页码 @returns 最多20名当前可选审核人 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function listReviewers(candidateId: string, keyword: string, page: number) {
  const value = await request(
    `/api/v1/reviews/reviewers?candidateId=${encodeURIComponent(candidateId)}&keyword=${encodeURIComponent(keyword)}&page=${page}`,
  );
  if (!Array.isArray(value) || value.length > 20) throw new Error('审核人响应不合法');
  return value.map((row) => parsePlatform('Reviewer', row));
}
/** @param candidateId 本人候选 @param reviewerId 明确本人或其他成员 @param requestId 输入不变的幂等键 @returns 新审核或原幂等结果 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function submitReview(candidateId: string, reviewerId: string, requestId: string) {
  return parsePlatform(
    'Review',
    await write('/api/v1/reviews', 'POST', { candidateId, reviewerId, requestId }),
  );
}
/** @param systemId 系统范围 @param field 可选审核搜索字段 @param scope 审核范围，省略ALL；不扩大对象权限 @param candidateId 可选成果UUID，省略不筛选 @param page 起始1 @param keyword 可选搜索词，省略或空串搜索全部当前授权记录；最多120字符 @returns 当前可见审核分页，不包含隐藏计数 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function listReviews(
  page: number,
  keyword = '',
  scope = 'ALL',
  candidateId = '',
  systemId = '',
  field = 'ALL',
) {
  return parsePlatform(
    'ReviewPage',
    await request(
      `/api/v1/reviews?page=${page}&keyword=${encodeURIComponent(keyword)}&scope=${encodeURIComponent(scope)}&candidateId=${encodeURIComponent(candidateId)}&systemId=${encodeURIComponent(systemId)}&field=${encodeURIComponent(field)}`,
    ),
  );
}
/** @param id 当前可见审核 @returns 最新快照与控制版本 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getReview(id: string) {
  return parsePlatform('Review', await request(`/api/v1/reviews/${encodeURIComponent(id)}`));
}
/** @param id 当前可见审核 @returns 已生成审核版本的资产清单；未显式生成时仍读原候选，不授予原包下载权 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getReviewReport(id: string) {
  return parsePlatform(
    'CandidateReport',
    await request(`/api/v1/reviews/${encodeURIComponent(id)}/report`),
  );
}
/** @param id 当前可见审核 @param path 清单资产路径 @returns IO后重新授权的纯文本 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function getReviewContent(id: string, path: string) {
  return parsePlatform(
    'CandidateContent',
    await request(
      `/api/v1/reviews/${encodeURIComponent(id)}/content?path=${encodeURIComponent(path)}`,
    ),
  );
}
/** @param id 受派审核UUID @param revision 期望版本 @param decision 确认/驳回 @param comment 审核依据1至2000字符 @returns 当前决定；不修改原包或发布 @throws {ApiFailure} 当前身份、动作或对象范围失效，以及版本冲突或响应契约不符时拒绝 */
export async function decideReview(
  id: string,
  revision: number,
  decision: 'CONFIRMED' | 'REJECTED',
  comment: string,
) {
  return parsePlatform(
    'Review',
    await write(`/api/v1/reviews/${encodeURIComponent(id)}/decide`, 'POST', {
      revision,
      decision,
      comment,
    }),
  );
}

/** @param id 本人已确认的旧审核UUID @param revision 当前审核版本 @param comment 整包条目确认依据，不为空 @returns 已显式生成审核副本的状态，不改变旧发布 @throws {ApiFailure} 当前权限、版本、原包或对象存储失败时拒绝 */
export async function migrateReviewArtifact(id: string, revision: number, comment: string) {
  return parsePlatform(
    'Review',
    await write(`/api/v1/reviews/${encodeURIComponent(id)}/artifact`, 'POST', {
      revision,
      decision: 'CONFIRMED',
      comment,
    }),
  );
}
