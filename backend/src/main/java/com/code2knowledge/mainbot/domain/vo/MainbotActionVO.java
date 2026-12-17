package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 可确认业务操作；参数与结果为固定工具投影，不携带凭证。 */
@Value
public class MainbotActionVO {
    /** 操作UUID。 */
    String id;

    /** 固定工具。 */
    String toolName;

    /** 操作名称。 */
    String title;

    /** 不可变待确认参数。 */
    java.util.Map<String, Object> arguments;

    /** PENDING、SUCCEEDED、REJECTED或FAILED。 */
    String status;

    /** 真实执行结果。 */
    java.util.Map<String, Object> result;

    /** 安全失败原因。 */
    String error;

    /** UTC创建时间。 */
    String createdAt;
}
