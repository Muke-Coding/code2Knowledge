package com.code2knowledge.candidate.domain.entity;

import lombok.Data;

/** 候选持久化元数据；记录不可变导入身份、原包摘要和无正文清单，原包由对象存储端口保存，不作为知识发布记录。 */
@Data
public class CandidateDO {
    /** IMPORTED或EXECUTED；原有审核标记不因此升级。 */
    private String mode;

    /** 平台执行关联的任务UUID；导入null。 */
    private String taskId;

    /** 平台执行关联的尝试UUID；导入null。 */
    private String attemptId;

    /** 候选UUID。 */
    private String id;

    /** 企业UUID。 */
    private String tenantId;

    /** 导入者UUID。 */
    private String ownerId;

    /** 实际提交设备UUID。 */
    private String deviceId;

    /** 客户端幂等UUID。 */
    private String requestId;

    /** 知识内容指纹。 */
    private String digest;

    /** 内部审核副本对象UUID；原包为空，不对外序列化此DO。 */
    private String reviewedObjectId;

    /** 原始ZIP摘要；内部审核引用时为审核副本摘要。 */
    private String archiveSha256;

    /** ZIP字节数。 */
    private long archiveBytes;

    /** 固定校验器JSON清单，不含正文。 */
    private String report;

    /** 接收时间。 */
    private String createdAt;

    /** 成果业务名称；平台执行取任务名称，导入取校验元数据或明确回退名。 */
    private String name;

    /** 固定业务产品名称，多个使用顿号连接；原包未声明为空。 */
    private String product;

    /** 固定业务域名称；原包未声明为空。 */
    private String domain;

    /** 平台任务固定业务范围；导入未声明为空，不推测正文。 */
    private String scope;

    /** 最近送审状态：UNSUBMITTED/PENDING/CONFIRMED/REJECTED，不代表发布。 */
    private String reviewState;

    /** 最近审核UUID；从未送审为空，审核读取仍独立校验。 */
    private String reviewId;
}
