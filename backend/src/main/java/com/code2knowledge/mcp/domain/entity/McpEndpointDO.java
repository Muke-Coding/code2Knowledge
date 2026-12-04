package com.code2knowledge.mcp.domain.entity;

import lombok.Data;

/** 独立MCP消费身份内部记录；令牌摘要不允许出现在HTTP列表和工具响应。 */
@Data
public class McpEndpointDO {
    /** 消费身份UUID，不是成员UUID。 */
    private String id;

    /** 所属可信企业UUID。 */
    private String tenantId;

    /** 接入名称。 */
    private String name;

    /** 256位随机令牌SHA256，仅内部校验。 */
    private String tokenHash;

    /** 固定工具白名单JSON数组。 */
    private String tools;

    /** 是否启用，撤销后false。 */
    private boolean enabled;

    /** 轮换或撤销的控制版本。 */
    private int revision;

    /** 明确令牌到期UTC时间。 */
    private String expiresAt;
}
