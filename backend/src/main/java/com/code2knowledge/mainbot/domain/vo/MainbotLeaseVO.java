package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 设备主助手租约；固定来源版本，不包含模型配置或宿主路径。 */
@Value
public class MainbotLeaseVO {
    /** 是否有任务。 */
    boolean available;

    /** 会话UUID。 */
    String sessionId;

    /** 轮次UUID。 */
    String turnId;

    /** 本轮租约令牌，不给模型。 */
    String claimToken;

    /** 固定系统；空字符串表示不绑定业务系统的普通对话。 */
    String systemId;

    /** 固定设备。 */
    String deviceId;

    /** 固定CLI。 */
    String agentId;

    /** 授权会话历史。 */
    java.util.List<MainbotMessageVO> messages;

    /** 本轮来源快照。 */
    java.util.List<com.code2knowledge.task.domain.vo.AnalysisSourceVO> sources;
}
