package com.code2knowledge.knowledge.domain.dto;

import lombok.Data;

/** 激活、回滚或停止提供的显式控制输入。 */
@Data
public class KnowledgeActivateDTO {
    /** 同集合READY版本UUID；空字符串明确停止提供。 */
    private String releaseId;

    /** 当前集合控制版本，必填。 */
    private Integer revision;
}
