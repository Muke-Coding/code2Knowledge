package com.code2knowledge.knowledge.domain.dto;

import lombok.Data;

/** 新建可复用业务知识集合输入；不自动创建空间或来源资源。 */
@Data
public class KnowledgeCollectionCreateDTO {
    /** 显式集合名称，1至120字符。 */
    private String name;
}
