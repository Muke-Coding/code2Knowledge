package com.code2knowledge.knowledge.domain.dto;

import lombok.Data;

/** 历史知识库显式关联；禁止通过名称猜测系统。 */
@Data
public class SystemKnowledgeBindDTO {
    /** 所属系统UUID。 */
    private String systemId;

    /** 已读取知识库版本。 */
    private Integer revision;
}
