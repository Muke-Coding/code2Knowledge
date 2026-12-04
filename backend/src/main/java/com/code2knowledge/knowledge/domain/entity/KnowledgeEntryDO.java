package com.code2knowledge.knowledge.domain.entity;

import lombok.Data;

/** 内部知识条目；正文和证据分列，禁止直接作为HTTP响应。 */
@Data
public class KnowledgeEntryDO {
    /** 所属不可变发布UUID。 */
    private String releaseId;

    /** 资产路径和条目ID组成的版本内唯一键。 */
    private String entryKey;

    /** 原始知识或图谱条目ID。 */
    private String knowledgeId;

    /** 业务记录、图节点或映射类别。 */
    private String kind;

    /** 业务名称，不含证据正文。 */
    private String title;

    /** 包内资产路径，仅作可追溯引用。 */
    private String assetPath;

    /** 移除证据及代码围栏的业务JSON文本。 */
    private String body;

    /** 独立存储的证据JSON，只通过证据权限接口返回。 */
    private String evidence;

    /** 集合内稳定包UUID，作为知识命名空间。 */
    private String packageId;

    /** 该条目最初所属的包版本UUID。 */
    private String originReleaseId;

    /** 已剥离证据及维护字段的业务检索文本。 */
    private String searchText;

    /** 检索文本SHA256，用于企业内同配置向量复用。 */
    private String contentHash;

    /** 跨库检索命中的集合UUID；局部查询为空串。 */
    private String collectionId;

    /** 跨库检索的集合名称；局部查询为空串。 */
    private String collectionName;
}
