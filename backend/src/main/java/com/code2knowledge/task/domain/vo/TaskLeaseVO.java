package com.code2knowledge.task.domain.vo;

import lombok.Value;

/** 设备领取结果；协议2携带无凭证来源定位，设备使用本机Git权限自动拉取，协议1仅为旧客户端兼容。 */
@Value
public class TaskLeaseVO {
    /** 是否领取到任务；false时其余文本为空、fence和sourceRevision为0。 */
    boolean available;

    /** 任务UUID，无任务为空。 */
    String taskId;

    /** 本次尝试UUID，无任务为空。 */
    String attemptId;

    /** 本次租约标识，不落日志。 */
    String leaseId;

    /** 尝试序号，旧尝试不能提交。 */
    int fence;

    /** 平台授权来源UUID。 */
    String sourceId;

    /** 创建任务时的来源配置版本快照。 */
    int sourceRevision;

    /** 设备自动拉取指定分支的最新提交。 */
    String branch;

    /** 协议2返回当前已授权来源定位，无任务为空串；协议1省略，以兼容严格字段校验。 */
    @com.fasterxml.jackson.annotation.JsonInclude(
            com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    String locator;
}
