package com.code2knowledge.knowledge.domain.entity;

import lombok.Data;

/** 后台持久化发布记录；状态和租约只由发布服务更新。 */
@Data
public class KnowledgeReleaseDO {
    /** 不可变发布UUID。 */
    private String id;

    /** 所属知识集合UUID。 */
    private String collectionId;

    /** 企业隔离UUID，仅内部使用。 */
    private String tenantId;

    /** 已确认候选UUID。 */
    private String candidateId;

    /** 绑定审核UUID。 */
    private String reviewId;

    /** 固定审核副本对应审核UUID；旧发布为null，不能读取时自动切换。 */
    private String reviewArtifactId;

    /** 候选内容摘要。 */
    private String digest;

    /** QUEUED、BUILDING、READY或FAILED。 */
    private String state;

    /** 排队时集合版本，激活时比较以拒绝过期结果。 */
    private int expectedRevision;

    /** 后台构建随机租约，未领取为null。 */
    private String leaseId;

    /** 不包含原文和内部异常的构建说明。 */
    private String message;

    /** 发布发起者UUID。 */
    private String actorId;

    /** 创建UTC时间。 */
    private String createdAt;

    /** 本次更新的稳定知识包UUID。 */
    private String packageId;

    /** 申请时的完整基线快照UUID，首次发布为空。 */
    private String baseReleaseId;
}
