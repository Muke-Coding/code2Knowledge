package com.code2knowledge.automation.domain.entity;

import lombok.Value;

/** 调度中仅保留知识包、起始发布、幂等键和阶段；不保存旧知识。 */
@Value
public class UpdateQueueDO {
    /** 待检查包。 */
    String packageId;

    /** 绑定发布，发生切换时不再沿用旧检查。 */
    String originReleaseId;

    /** 随机幂等键。 */
    String requestId;

    /** 是否已经发起检查。 */
    boolean checking;
}
