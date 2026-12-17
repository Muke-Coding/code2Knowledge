package com.code2knowledge.knowledge.domain.dto;

import lombok.Data;

/** 发布请求必须绑定已确认审核及集合版本，不携带知识正文。 */
@Data
public class KnowledgePublishDTO {
    /** 当前可读的已确认审核UUID。 */
    private String reviewId;

    /** 当前集合控制版本。 */
    private Integer revision;

    /** 显式更新的同集合包UUID；空值按工单血缘复用，否则创建新包。 */
    private String packageId;

    /** 新建包名称，空值使用候选业务名称；不据名称覆盖已有包。 */
    private String packageName;

    /** 显式升级当前活动旧发布的UUID；普通发布为null，服务端核对集合/候选/审核并复用原包身份。 */
    private String upgradeReleaseId;
}
