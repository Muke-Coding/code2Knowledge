package com.code2knowledge.mcp.domain.vo;

import java.util.List;
import lombok.Value;

/** MCP接入公开元数据，不返回令牌摘要或创建者的资源权限。 */
@Value
public class McpEndpointVO {
    /** 消费身份UUID。 */
    String id;

    /** 接入显示名称。 */
    String name;

    /** 精确集合范围，始终按此白名单检索。 */
    List<String> collectionIds;

    /** 允许执行的只读工具。 */
    List<String> tools;

    /** 启用状态。 */
    boolean enabled;

    /** 控制版本，轮换或撤销使用。 */
    int revision;

    /** 到期UTC时间。 */
    String expiresAt;
}
