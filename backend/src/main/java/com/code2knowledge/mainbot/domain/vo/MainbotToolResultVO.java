package com.code2knowledge.mainbot.domain.vo;

import lombok.Value;

/** 工具调用结果；参数错误为结构化失败，不扩大动作或来源权限。 */
@Value
public class MainbotToolResultVO {
    /** 是否成功。 */
    boolean ok;

    /** 固定业务投影。 */
    java.util.Map<String, Object> data;

    /** 安全失败说明。 */
    String error;
}
