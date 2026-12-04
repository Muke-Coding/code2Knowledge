package com.code2knowledge.mcp.domain.vo;

import lombok.Value;

/** 创建或轮换时一次性显示；前端只驻内存，不写localStorage，响应禁止缓存。 */
@Value
public class McpCredentialVO {
    /** 消费身份UUID。 */
    String id;

    /** 本次新令牌，仅本响应返回，不保存明文。 */
    String token;

    /** 当前控制版本。 */
    int revision;
}
