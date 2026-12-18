package com.code2knowledge.workorder.domain.entity;

import lombok.Data;

/** 工单持久化快照；仅工单服务使用，来源名称与执行内容由当前授权接口读取。 */
@Data
public class WorkorderDO {
    /** 企业内稳定工单UUID。 */
    private String id;

    /** 当前可信企业UUID。 */
    private String tenantId;

    /** 创建成员UUID；设备与任务仍按所有者隔离。 */
    private String ownerId;

    /** 经类型校验的草稿JSON，仅允许逆向输入字段。 */
    private String definition;

    /** 乐观控制版本，从0递增。 */
    private int revision;

    /** 最近一次关联任务UUID；尚未执行为null。 */
    private String currentTaskId;

    /** 当前任务的发布投影；历史成功优先，未发布为NONE，不受知识集合停止发布影响。 */
    private String publicationState;

    /** 创建UTC时间，数据库生成。 */
    private String createdAt;

    /** 最近修改UTC时间，数据库生成。 */
    private String updatedAt;

    /** 全量、增量更新或校准。 */
    private String updateMode;

    /** 关联包，新建时为空。 */
    private String packageId;

    /** 查询时按当前尝试及可见成果即时推导，不写入工单。 */
    private String state;
}
