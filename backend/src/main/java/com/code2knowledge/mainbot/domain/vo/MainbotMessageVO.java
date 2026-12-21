package com.code2knowledge.mainbot.domain.vo;

import lombok.Getter;
import lombok.RequiredArgsConstructor;

/** 会话可读消息；正文是不可信参考数据，不执行HTML。 */
@Getter
@RequiredArgsConstructor
public class MainbotMessageVO {
    /** 本消息附件；旧消息为空，不在消息正文内嵌入二进制。 */
    @lombok.Setter
    java.util.List<MainbotAttachmentVO> attachments = java.util.Collections.emptyList();

    /** 消息UUID。 */
    final String id;

    /** user、assistant或tool。 */
    final String role;

    /** message、thinking、tool或error。 */
    final String kind;

    /** 正文或增量。 */
    final String content;

    /** UTC创建时间。 */
    final String createdAt;

    /** 工具名，无则空串。 */
    final String toolName;

    /** 同次工具调用关联标识，无则空串；不作为授权或可执行地址。 */
    final String toolCallId;

    /** running、done或error。 */
    final String state;
}
