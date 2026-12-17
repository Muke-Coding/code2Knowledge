package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 当前轮次授权及租约确认；false时设备必须取消计算。 */
@Value
public class MainbotAckVO {
    /** 当前请求是否有效。 */
    boolean valid;
}
