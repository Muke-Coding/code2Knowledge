package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 会话可读消息；正文是不可信参考数据，不执行HTML。 */
@Value
public class MainbotMessageVO {
    /** 消息UUID。 */
    String id;

    /** user、assistant或tool。 */
    String role;

    /** message、thinking、tool或error。 */
    String kind;

    /** 正文或增量。 */
    String content;

    /** UTC创建时间。 */
    String createdAt;

    /** 工具名，无则空串。 */
    String toolName;

    /** 同次工具调用关联标识，无则空串；不作为授权或可执行地址。 */
    String toolCallId;

    /** running、done或error。 */
    String state;
}
