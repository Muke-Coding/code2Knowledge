package com.code2knowledge.review.domain.entity;

import lombok.Data;

/** 审核域的不可变整包确认副本元数据；对象和清单独立保存，不能替代原始候选或代码核验结论。 */
@Data
public class ReviewArtifactDO {
    /** 本次确认审核UUID，一次审核最多一个副本。 */
    private String reviewId;

    /** 企业UUID，所有内部查询必须携带。 */
    private String tenantId;

    /** 原始候选UUID，始终保留。 */
    private String candidateId;

    /** 审核副本私有对象UUID，与候选键不同。 */
    private String objectId;

    /** 原始内容摘要，绑定送审版本。 */
    private String originalDigest;

    /** 审核副本文件清单摘要。 */
    private String digest;

    /** 审核ZIP字节SHA256。 */
    private String archiveSha256;

    /** 审核ZIP大小，单位字节。 */
    private long archiveBytes;

    /** 审核副本逐文件摘要清单JSON，不含正文。 */
    private String report;

    /** 实际确认或历史迁移操作者UUID。 */
    private String generatedBy;

    /** 本次整包确认依据，历史迁移独立于旧审核意见。 */
    private String confirmationComment;

    /** 生成时间ISO文本，由数据库提供。 */
    private String generatedAt;
}
