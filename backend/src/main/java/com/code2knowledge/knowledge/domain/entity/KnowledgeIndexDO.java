package com.code2knowledge.knowledge.domain.entity;

import lombok.Data;

/** 可重建的独立向量索引任务；单发布租约互斥，完成后才切换索引指针。 */
@Data
public class KnowledgeIndexDO {
    /** 本次索引UUID。 */
    private String id;

    /** 可信企业UUID。 */
    private String tenantId;

    /** 不可变知识快照UUID。 */
    private String releaseId;

    /** 发起成员UUID，完成前重新鉴权。 */
    private String actorId;

    /** 供应商、端点、模型、维度和文本版本的摘要身份。 */
    private String modelKey;

    /** QUEUED、BUILDING、READY或FAILED。 */
    private String state;

    /** 安全状态说明，不含端点、密钥或正文。 */
    private String message;

    /** 已持久化完成的业务条目数；接管时重新统计。 */
    private int processedEntries;

    /** 当前快照业务条目总数。 */
    private int totalEntries;

    /** 已持久化的独立片段向量数。 */
    private int fragmentCount;

    /** 最近一次进度或完成时间，数据库时区转换后返回ISO时间。 */
    private java.time.OffsetDateTime updatedAt;

    /** 当前随机租约，不向浏览器暴露。 */
    private String leaseId;
}
