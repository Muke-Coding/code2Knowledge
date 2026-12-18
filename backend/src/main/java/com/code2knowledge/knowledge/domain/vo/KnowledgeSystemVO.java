package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 已授权知识筛选项，不提供系统目录描述。 */
@Value
public class KnowledgeSystemVO {
    /** 系统UUID。 */
    String id;

    /** 可见知识库名称。 */
    String name;
}
