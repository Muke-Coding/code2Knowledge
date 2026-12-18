package com.code2knowledge.automation.domain.vo;

import lombok.Value;

/** 可见系统策略，不返回令牌、摘要或其他保存人的设备标识。 */
@Value
public class UpdatePolicyVO {
    /** 触发类型。 */
    String trigger;

    /** 变更后的动作。 */
    String action;

    /** 上海时区时刻。 */
    String time;

    /** 本人设备或空串。 */
    String deviceId;

    /** 选择的 CLI。 */
    String agentId;

    /** 是否配置推送令牌。 */
    boolean configured;

    /** 最近调度状态。 */
    String state;

    /** 配置版本。 */
    int revision;
}
