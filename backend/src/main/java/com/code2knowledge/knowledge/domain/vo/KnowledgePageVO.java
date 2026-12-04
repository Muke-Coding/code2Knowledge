package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 已授权集合固定20条分页。 */
@Value
public class KnowledgePageVO {
    /** 当前页已授权集合。 */
    java.util.List<KnowledgeCollectionVO> items;

    /** 起始1的当前页码。 */
    int page;

    /** 授权过滤后的集合总数。 */
    long total;
}
