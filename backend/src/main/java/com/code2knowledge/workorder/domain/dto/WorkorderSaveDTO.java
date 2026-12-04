package com.code2knowledge.workorder.domain.dto;

import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import lombok.Data;

/** 工单草稿保存契约；允许业务必填项未完成，不接受模型、命令、凭证或任意JSON字段。 */
@Data
public class WorkorderSaveDTO {
    /** 已读取的控制版本；创建时为0，更新必须等于服务器版本。 */
    private Integer revision;

    /** 类型化业务输入；未选择的字段允许null，正式执行由逆向服务完整验证。 */
    private AnalysisCreateDTO definition;
}
