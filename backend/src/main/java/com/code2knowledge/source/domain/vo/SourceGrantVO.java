package com.code2knowledge.source.domain.vo;

import lombok.Value;

/** 已退役来源授权的历史契约；旧HTTP接口返回410，实际分析范围由系统授权决定。 */
@Value
public class SourceGrantVO {
    /** 被授权同企业成员UUID，可包含引导管理员。 */
    String memberId;

    /** 被授权成员公开名称。 */
    String displayName;

    /** 授权时的来源配置版本。 */
    int sourceRevision;

    /** 是否仍匹配当前来源配置；不等于成员已有角色动作或设备访问权。 */
    boolean current;
}
