package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 本人会话公开视图；列表不附正文，读取详情重查当前范围授权。 */
@Value
public class MainbotSessionVO {
    /** 会话UUID。 */
    String id;

    /** 会话名称。 */
    String title;

    /** 固定系统；空字符串表示不绑定业务系统的普通对话。 */
    String systemId;

    /** 固定本人设备。 */
    String deviceId;

    /** 固定CLI。 */
    String agentId;

    /** 当前会话状态。 */
    String state;

    /** 安全错误。 */
    String error;

    /** UTC更新时间。 */
    String updatedAt;

    /** 按顺序的消息。 */
    java.util.List<MainbotMessageVO> messages;

    /** 待确认及已处理操作。 */
    java.util.List<MainbotActionVO> actions;
}
