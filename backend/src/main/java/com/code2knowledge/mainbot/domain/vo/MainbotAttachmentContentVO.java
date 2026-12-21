package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 已授权下载结果；原文仅从专用附件端点返回。 */
@Value
public class MainbotAttachmentContentVO {
    /** 已验证内容类型。 */
    String mimeType;

    /** 安全文件名。 */
    String name;

    /** 附件原始字节。 */
    byte[] content;
}
