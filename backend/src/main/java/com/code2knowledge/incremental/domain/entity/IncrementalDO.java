package com.code2knowledge.incremental.domain.entity;

import lombok.Data;

/** 增量请求与审计归属，租约不返回浏览器。 */
@Data
public class IncrementalDO {
    /** 操作幂等UUID。 */
    private String requestId;

    /** 可信租户。 */
    private String tenantId;

    /** 发起成员。 */
    private String ownerId;

    /** 本人设备。 */
    private String deviceId;

    /** 系统知识库。 */
    private String collectionId;

    /** 稳定知识包。 */
    private String packageId;

    /** 基准包的原始发布。 */
    private String originReleaseId;

    /** 检查或增量或校准。 */
    private String mode;

    /** 执行CLI。 */
    private String agentId;

    /** 当前检查或执行状态。 */
    private String state;

    /** 设备检查租约。 */
    private String leaseId;

    /** 完成检测时间。 */
    private String checkedAt;

    /** 变化文件数。 */
    private Integer changedFiles;

    /** 仓库别名到固定目标提交的映射。 */
    private String targets;

    /** 正式任务标识。 */
    private String taskId;

    /** 新工单标识。 */
    private String workorderId;
}
