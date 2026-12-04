package com.code2knowledge.candidate.domain.vo;

import lombok.Value;

/** 知识成果业务摘要响应；仅输出当前获授权的不可变版本摘要，不包含底层对象键、租户或其他导入者信息。 */
@Value
public class CandidateSummaryVO {
    /** 候选UUID。 */
    String id;

    /** 知识版本指纹，不是正式发布版本。 */
    String digest;

    /** 原始包字节数。 */
    long archiveBytes;

    /** 接收时间。 */
    String createdAt;

    /** IMPORTED为既有包导入，EXECUTED为当前租约执行回传；接入方式不决定审核或发布状态。 */
    String mode;

    /** 成果业务名称；平台执行取任务名称，导入取校验元数据或明确回退名。 */
    String name;

    /** 固定业务产品名称，多个使用顿号连接；原包未声明为空。 */
    String product;

    /** 固定业务域名称；原包未声明为空。 */
    String domain;

    /** 平台任务固定业务范围；导入未声明为空，不推测正文。 */
    String scope;

    /** 最近送审状态：UNSUBMITTED/PENDING/CONFIRMED/REJECTED，不代表发布。 */
    String reviewState;

    /** 最近审核UUID；从未送审为空，审核读取仍独立校验。 */
    String reviewId;

    /** 平台生成任务UUID；导入为空，任务页面继续校验本人权限。 */
    String taskId;
}
