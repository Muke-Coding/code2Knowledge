package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 发布历史公开状态；READY不必然是当前激活版本。 */
@Value
public class KnowledgeReleaseVO {
    /** 不可变发布UUID。 */
    String id;

    /** 所属知识集合UUID。 */
    String collectionId;

    /** 已确认候选UUID。 */
    String candidateId;

    /** 绑定审核UUID。 */
    String reviewId;

    /** 候选内容摘要。 */
    String digest;

    /** QUEUED、BUILDING、READY或FAILED。 */
    String state;

    /** 不包含原文和内部异常的构建说明。 */
    String message;

    /** 创建UTC时间。 */
    String createdAt;

    /** 是否固定整包confirmed的审核版本；旧发布为false，旧文件不会自动改变。 */
    boolean reviewedArtifact;
}
