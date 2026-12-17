package com.code2knowledge.review.domain.vo;

import lombok.Value;

/** 当前本人可见审核，整包确认不代表代码VERIFIED或发布。 */
@Value
public class ReviewVO {
    /** 审核UUID。 */
    String id;

    /** 不可变候选UUID。 */
    String candidateId;

    /** 固定任务名称或已校验材料业务标识，仅供显示。 */
    String name;

    /** 送审时资产摘要。 */
    String digest;

    /** 送审成员UUID。 */
    String submitterId;

    /** 指定审核成员UUID。 */
    String reviewerId;

    /** 提交人当前显示名称，不作为身份依据。 */
    String submitterName;

    /** 审核人当前显示名称，不作为身份依据。 */
    String reviewerName;

    /** SELF自审或ASSIGNED指定他人。 */
    String method;

    /** PENDING/CONFIRMED/REJECTED，确认不是发布。 */
    String state;

    /** 控制版本，每次决定增加。 */
    int revision;

    /** 审核意见，待审为空。 */
    String comment;

    /** 提交时间ISO文本。 */
    String createdAt;

    /** 决定时间，待审为空。 */
    String decidedAt;

    /** 是否已持久保存整包条目confirmed的独立审核版本；旧审核未迁移为false。 */
    boolean artifactReady;
}
