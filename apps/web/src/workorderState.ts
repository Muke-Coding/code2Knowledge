/** 首页与工单列表共享可见的生命周期与操作。 */
import type { Workorder } from '@c2k/contracts';
/** 工单的状态标签、颜色与当前可查看的主要内容。 */
export const lifecycle: Record<string, [string, string, string]> = {
  DRAFT: ['草稿', 'default', '继续编辑'],
  QUEUED: ['排队中', 'processing', '查看执行'],
  RUNNING: ['执行中', 'processing', '查看执行'],
  FAILED: ['执行失败', 'error', '查看原因'],
  EXPIRED: ['已过期', 'warning', '查看执行'],
  CANCELLED: ['已取消', 'default', '查看执行'],
  SUCCEEDED: ['执行成功', 'success', '查看执行'],
  UNSUBMITTED: ['待提交', 'gold', '查看成果'],
  PENDING: ['待审核', 'gold', '查看成果'],
  REJECTED: ['已驳回', 'error', '查看成果'],
  TO_PUBLISH: ['待发布', 'blue', '查看成果'],
  PUBLISHING: ['发布中', 'processing', '查看发布'],
  PUBLISH_FAILED: ['发布失败', 'error', '查看发布'],
  COMPLETED: ['已完成', 'success', '查看详情'],
  UNKNOWN: ['未知', 'default', '查看'],
};
/** @param row 服务端工单 @returns 兼容历史工单的展示状态 */
export function orderState(row: Workorder) {
  return (
    row.state ||
    (row.publicationState === 'READY'
      ? 'COMPLETED'
      : ['BUILDING', 'QUEUED'].includes(row.publicationState)
        ? 'PUBLISHING'
        : row.publicationState === 'FAILED'
          ? 'PUBLISH_FAILED'
          : row.currentTaskId
            ? 'UNKNOWN'
            : 'DRAFT')
  );
}
/** @param row 当前工单 @returns 状态展示与主操作 */
export function orderLabels(row: Workorder) {
  if (row.updateMode === 'UPDATE' && orderState(row) === 'DRAFT')
    return ['草稿', 'default', '查看草稿'] as const;
  return lifecycle[orderState(row)] ?? lifecycle.UNKNOWN!;
}
