package com.code2knowledge.incremental.domain.dto;

import lombok.Data;

/** 用户明确选择的更新方式和设备，不接受客户端覆盖基线。 */
@Data
public class UpdateRequestDTO {
    /** 操作幂等UUID。 */
    private String requestId;

    /** 稳定知识包。 */
    private String packageId;

    /** 本人设备。 */
    private String deviceId;

    /** 执行CLI。 */
    private String agentId;

    /** 检查或增量或校准。 */
    private String mode;
}
