package com.code2knowledge.knowledge.domain.entity;

import lombok.Data;

/** 知识包身份及当前快照引用；属于集合，不按名称推测来源归属。 */
@Data
public class KnowledgePackageDO {
    /** 集合内稳定包UUID。 */
    private String id;

    /** 所属可信企业UUID。 */
    private String tenantId;

    /** 所属集合UUID。 */
    private String collectionId;

    /** 用户可识别的包名称。 */
    private String name;

    /** 工单或显式创建的稳定血缘键。 */
    private String lineageKey;

    /** 当前快照内该包的原始发布UUID，未发布为空。 */
    private String originReleaseId;
}
