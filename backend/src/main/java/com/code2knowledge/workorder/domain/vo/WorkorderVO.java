package com.code2knowledge.workorder.domain.vo;

import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import java.util.List;
import lombok.Value;

/** 本人工单响应；不包含来源正文、设备凭证或未经授权的候选内容。 */
@Value
public class WorkorderVO {
    /** 稳定工单UUID。 */
    String id;

    /** 并发保存及执行所需的控制版本。 */
    int revision;

    /** 已保存的业务配置；草稿字段可以null。 */
    AnalysisCreateDTO definition;

    /** 当前关联任务UUID，无任务为空字符串。 */
    String currentTaskId;

    /** 按创建顺序记录的任务UUID，不赋予任务访问权。 */
    List<String> executionIds;

    /** 当前任务发布状态NONE、QUEUED、BUILDING、READY或FAILED；READY表示工单已完成，停止发布不重新打开。 */
    String publicationState;

    /** 本人当前可见的执行、审核和发布阶段。 */
    String state;

    /** 创建UTC时间。 */
    String createdAt;

    /** 更新UTC时间。 */
    String updatedAt;

    /** 全量、增量更新或校准。 */
    String updateMode;

    /** 关联包，新建时为空。 */
    String packageId;
}
