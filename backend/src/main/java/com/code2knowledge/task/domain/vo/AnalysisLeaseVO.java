package com.code2knowledge.task.domain.vo;

import lombok.Value;

/** 独立协议的逆向租约，空租约其余字段为空；模型仅在运行时配置。 */
@Value
public class AnalysisLeaseVO {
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

    /** 设备使用本机Git权限自动拉取该分支最新提交。 */
    String branch;

    /** 产品稳定slug */
    String product;

    /** 业务域稳定slug */
    String domain;

    /** 明确业务范围，不是脚本 */
    String scope;

    /** 显式资料选择 */
    String documentsChoice;

    /** 全部固定来源快照 */
    java.util.List<AnalysisSourceVO> sources;

    /** 固定执行CLI；无领取为空字符串，历史任务为legacy，不携带模型或身份。 */
    String agentId;

    /** 固定提交及审核副本，普通任务省略。 */
    @com.fasterxml.jackson.annotation.JsonInclude(
            com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    @lombok.ToString.Exclude
    java.util.Map<String, Object> incremental;
}
