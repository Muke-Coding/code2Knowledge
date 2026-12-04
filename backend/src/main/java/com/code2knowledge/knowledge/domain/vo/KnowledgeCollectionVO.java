package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 授权知识集合摘要；不返回隐式来源分析能力。 */
@Value
public class KnowledgeCollectionVO {
    /** 知识集合UUID。 */
    String id;

    /** 业务集合名称。 */
    String name;

    /** 当前激活版本UUID，未发布为空。 */
    String activeReleaseId;

    /** 集合控制版本。 */
    int revision;
}
