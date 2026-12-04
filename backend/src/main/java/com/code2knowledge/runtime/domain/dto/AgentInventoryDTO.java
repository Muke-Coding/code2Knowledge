package com.code2knowledge.runtime.domain.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import java.util.List;
import lombok.Getter;
import lombok.Setter;

/** 设备固定CLI清单输入；仅探测事实，不接受模型、账号、密钥或执行路径。 */
@Getter
@Setter
public class AgentInventoryDTO {
    /** 四个固定CLI结果；不能缺项或重复，版本仅数字。 */
    private List<AgentProbeDTO> agents;

    /**
     * @param name 未注册字段名，不记录
     * @param value 额外正文，不保存
     * @throws IllegalArgumentException 额外字段触发HTTP400
     */
    @JsonAnySetter
    public void rejectUnknown(String name, Object value) {
        throw new IllegalArgumentException("探测清单不接受额外字段");
    }
}
