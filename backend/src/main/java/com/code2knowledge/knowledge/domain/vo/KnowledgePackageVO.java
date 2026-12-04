package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 可见知识包元数据；不泄露血缘内部键或候选内容。 */
@Value
public class KnowledgePackageVO {
    /** 稳定包UUID。 */
    String id;

    /** 业务包名称。 */
    String name;

    /** 当前快照内原始包版本，尚未发布为空。 */
    String originReleaseId;
}
