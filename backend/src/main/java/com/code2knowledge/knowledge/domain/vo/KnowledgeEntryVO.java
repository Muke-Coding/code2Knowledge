package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 知识阅读与检索公开结果；永不携带证据列、原包或源码正文。 */
@Value
public class KnowledgeEntryVO {
    /** 所属不可变发布UUID。 */
    String releaseId;

    /** 资产路径和条目ID组成的版本内唯一键。 */
    String entryKey;

    /** 原始知识或图谱条目ID。 */
    String knowledgeId;

    /** 业务记录、图节点或映射类别。 */
    String kind;

    /** 业务名称，不含证据正文。 */
    String title;

    /** 包内资产路径，仅作可追溯引用。 */
    String assetPath;

    /** 移除证据及代码围栏的业务JSON文本。 */
    String body;

    /** 所属稳定知识包UUID，历史未归属为空。 */
    String packageId;

    /** 该条目原始包版本UUID，区别于当前集合快照。 */
    String originReleaseId;

    /** 跨库检索命中的集合UUID；局部查询为空串。 */
    String collectionId;

    /** 跨库检索的集合名称；局部查询为空串。 */
    String collectionName;
}
