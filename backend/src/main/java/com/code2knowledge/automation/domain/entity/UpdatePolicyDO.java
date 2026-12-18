package com.code2knowledge.automation.domain.entity;

import lombok.Getter;
import lombok.Setter;

/** 单系统的手动/自动更新策略。摘要只在服务内用于常量时间校验。 */
@Getter
@Setter
public class UpdatePolicyDO {
    /** 绑定的系统。 */
    private String systemId;

    /** 当前企业。 */
    private String tenantId;

    /** 策略保存人。 */
    private String ownerId;

    /** 保存时账号认证版本。 */
    private int ownerVersion;

    /** 乐观锁，初次写入从零开始。 */
    private int revision;

    /** 手动、每日或推送。 */
    private String trigger;

    /** 检查、草稿或执行。 */
    private String action;

    /** 北京时间 HH:mm。 */
    private String time;

    /** 保存人的设备。 */
    private String deviceId;

    /** 指定 CLI。 */
    private String agentId;

    /** 推送令牌摘要，未配置为空串。 */
    private String secretDigest;

    /** 每日或合并后的推送触发到期；区别于正在轮询的队列。 */
    private boolean triggered;

    /** 安全诊断描述。 */
    private String state;
}
