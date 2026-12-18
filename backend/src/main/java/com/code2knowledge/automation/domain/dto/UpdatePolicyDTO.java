package com.code2knowledge.automation.domain.dto;

import lombok.Getter;
import lombok.Setter;

/** 管理员的策略变更输入，避免自动生成含推送令牌的 toString。 */
@Getter
@Setter
public class UpdatePolicyDTO {
    /** 手动 MANUAL、每日 DAILY 或 WEBHOOK。 */
    private String trigger;

    /** 标记 NOTIFY、建草稿 DRAFT 或执行 RUN。 */
    private String action;

    /** 按上海时区的每日时间。 */
    private String time;

    /** 当前用户持有的设备。 */
    private String deviceId;

    /** 设备上的 CLI。 */
    private String agentId;

    /** 仅设置或轮换时传入。 */
    private String secret;

    /** 读取到的策略版本，首次为零。 */
    private Integer revision;
}
