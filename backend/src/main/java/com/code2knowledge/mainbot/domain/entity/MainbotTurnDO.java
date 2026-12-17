package com.code2knowledge.mainbot.domain.entity;

import lombok.Data;

/** Mainbot 单轮任务租约；设备重启不自动重放模型，过期须明确重新发送。 */
@Data
public class MainbotTurnDO {
    /** 轮次UUID，与用户消息ID相同。 */
    private String id;

    /** 固定会话UUID。 */
    private String sessionId;

    /** 固定企业。 */
    private String tenantId;

    /** 固定成员。 */
    private String ownerId;

    /** 固定设备。 */
    private String deviceId;

    /** 轮次状态。 */
    private String state;

    /** 租约摘要，不返回模型。 */
    private String claimHash;

    /** 数据库时钟判断过期。 */
    private boolean expired;
}
