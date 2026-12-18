package com.code2knowledge.runtime.domain.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import lombok.Getter;
import lombok.Setter;

/** 单个CLI安全探测结果；不代表登录状态或可执行任务。 */
@Getter
@Setter
public class AgentProbeDTO {
    /** 固定claude/codex/opencode/codebuddy标识。 */
    private String id;

    /** FOUND/NOT_FOUND/UNAVAILABLE探测事实。 */
    private String state;

    /** 数字版本；未成功时为空字符串。 */
    private String version;

    /** 固定诊断枚举；历史设备不携带该字段。 */
    @com.fasterxml.jackson.annotation.JsonInclude(
            com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    private String diagnostic;

    /**
     * @param name 未注册字段名称，不记录
     * @param value 任意附加内容，不存储
     * @throws IllegalArgumentException 出现额外字段时HTTP400
     */
    @JsonAnySetter
    public void rejectUnknown(String name, Object value) {
        throw new IllegalArgumentException("探测结果不接受额外字段");
    }
}
