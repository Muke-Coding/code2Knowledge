package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 本人会话附件元数据；不包含正文、存储路径或访问凭证。 */
@Value
public class MainbotAttachmentVO {
    /** 平台生成的附件UUID。 */
    String id;

    /** 上传时的安全文件名，仅作展示。 */
    String name;

    /** 平台校验的内容类型。 */
    String mimeType;

    /** 实际文件字节数。 */
    long size;
}
