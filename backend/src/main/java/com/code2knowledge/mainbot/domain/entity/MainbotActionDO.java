package com.code2knowledge.mainbot.domain.entity;

import lombok.Data;

/** 不可变待确认操作；只保存固定工具参数，确认时再次授权且执行结果同事务持久化。 */
@Data
public class MainbotActionDO {
    /** 确认单UUID。 */
    private String id;

    /** 会话UUID。 */
    private String sessionId;

    /** 固定工具名称。 */
    private String toolName;

    /** 精确规范参数JSON。 */
    private String argumentsJson;

    /** 确认状态。 */
    private String status;

    /** 已执行结果JSON。 */
    private String resultJson;

    /** 安全失败说明。 */
    private String error;

    /** UTC创建时间。 */
    private String createdAt;
}
