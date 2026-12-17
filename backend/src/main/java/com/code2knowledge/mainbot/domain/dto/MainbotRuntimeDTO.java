package com.code2knowledge.mainbot.domain.dto;

import lombok.Data;

/** 设备轮次请求封套；身份来自专用Bearer，claimToken只用于当前轮次。 */
@Data
public class MainbotRuntimeDTO {
    /** 当前轮次随机租约，不传给模型。 */
    private String claimToken;

    /** 事件或工具请求幂等UUID。 */
    private String id;

    /** 消息类型。 */
    private String kind;

    /** 增量正文。 */
    private String content;

    /** 事件工具名。 */
    private String toolName;

    /** 同次工具调用关联标识，无则空串。 */
    private String toolCallId;

    /** 事件或完成状态。 */
    private String state;

    /** 固定调用工具名。 */
    private String name;

    /** 固定工具参数。 */
    private java.util.Map<String, Object> arguments;

    /** 完成时失败原因。 */
    private String error;
}
