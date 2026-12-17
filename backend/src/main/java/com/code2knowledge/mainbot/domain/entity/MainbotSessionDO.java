package com.code2knowledge.mainbot.domain.entity;

import lombok.Data;

/** Mainbot 本人会话事实；模型和源码不在平台执行，状态由当前轮次驱动。 */
@Data
public class MainbotSessionDO {
    /** 会话UUID。 */
    private String id;

    /** 所属企业。 */
    private String tenantId;

    /** 发起成员。 */
    private String ownerId;

    /** 创建时账户认证版本。 */
    private int ownerVersion;

    /** 固定业务系统；null表示不绑定系统的普通对话。 */
    private String systemId;

    /** 本人设备。 */
    private String deviceId;

    /** 固定CLI。 */
    private String agentId;

    /** 会话标题。 */
    private String title;

    /** IDLE、QUEUED、RUNNING、FAILED或CANCELLED。 */
    private String state;

    /** 安全失败说明。 */
    private String error;

    /** UTC更新时间。 */
    private String updatedAt;
}
