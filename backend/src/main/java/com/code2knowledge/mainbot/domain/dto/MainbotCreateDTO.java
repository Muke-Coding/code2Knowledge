package com.code2knowledge.mainbot.domain.dto;

import lombok.Data;

/** 创建会话输入；不接收模型地址、身份、命令或企业字段。 */
@Data
public class MainbotCreateDTO {
    /** 客户端幂等UUID。 */
    private String id;

    /** 会话名称。 */
    private String title;

    /** 已授权系统。 */
    private String systemId;

    /** 本人设备。 */
    private String deviceId;

    /** claude或codex。 */
    private String agentId;
}
