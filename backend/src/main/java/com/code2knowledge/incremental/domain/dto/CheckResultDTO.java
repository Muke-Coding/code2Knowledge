package com.code2knowledge.incremental.domain.dto;

import lombok.Data;

/** 设备只回传提交和统计，不含源码。 */
@Data
public class CheckResultDTO {
    /** 操作幂等UUID。 */
    private String requestId;

    /** 设备检查租约。 */
    private String leaseId;

    /** 当前检查或执行状态。 */
    private String state;

    /** 变化文件数。 */
    private Integer changedFiles;

    /** 仓库别名到固定目标提交的映射。 */
    private java.util.Map<String, String> targets;
}
