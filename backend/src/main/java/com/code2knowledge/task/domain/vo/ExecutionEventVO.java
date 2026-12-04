package com.code2knowledge.task.domain.vo;

import lombok.Value;

/** 当前尝试Agent输出；读取仍受任务归属及来源权限约束，正文不代表产物校验通过。 */
@Value
public class ExecutionEventVO {
    /** 服务端递增序号字符串，避免JavaScript长整数精度损失。 */
    String id;

    /** 对应不可变尝试UUID，重试不会复用。 */
    String attemptId;

    /** 当前尝试的递增片段序号，用于增量恢复。 */
    Integer sequence;

    /** stdout/stderr为Agent原始管道，runtime为设备固定操作日志。 */
    String stream;

    /** 规范化日志（历史原始输出保留）字节的标准Base64；浏览器终端解码呈现。 */
    String data;

    /** 平台接收事件的UTC时间，不采用设备时钟。 */
    String createdAt;
}
