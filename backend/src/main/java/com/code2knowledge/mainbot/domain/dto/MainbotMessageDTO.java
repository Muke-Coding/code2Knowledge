package com.code2knowledge.mainbot.domain.dto;

import lombok.Data;

/** 用户消息创建；相同ID相同正文重放幂等，不自动创建草稿。 */
@Data
public class MainbotMessageDTO {
    /** 客户端消息UUID。 */
    private String id;

    /** 用户需求正文。 */
    private String content;
}
