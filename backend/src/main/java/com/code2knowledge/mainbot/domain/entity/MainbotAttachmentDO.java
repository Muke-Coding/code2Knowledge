package com.code2knowledge.mainbot.domain.entity;

import lombok.Data;

/** 会话附件私有存储行；仅本人浏览器或当前受权轮次可以读取。 */
@Data
public class MainbotAttachmentDO {
    /** 平台UUID。 */
    private String id;

    /** 会话UUID。 */
    private String sessionId;

    /** 绑定的用户消息UUID。 */
    private String messageId;

    /** 展示文件名，不作为本机路径。 */
    private String name;

    /** 已校验类型。 */
    private String mimeType;

    /** 实际字节数。 */
    private long size;

    /** 附件原文，不随历史列表响应下发。 */
    private byte[] content;
}
