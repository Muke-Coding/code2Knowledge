package com.code2knowledge.directory.domain.vo;

import lombok.Value;

/** 本人目录选择状态；不暴露本机路径、文件清单或设备凭证。 */
@Value
public class DirectorySelectionVO {
    /** 选择请求UUID。 */
    String id;

    /** 所有者设备UUID。 */
    String deviceId;

    /** 平台资料来源UUID。 */
    String sourceId;

    /** 创建时来源配置版本。 */
    int sourceRevision;

    /** PENDING、CLAIMED、COMPLETED、CANCELLED、FAILED或EXPIRED。 */
    String state;

    /** 登记文件数；未完成为0。 */
    int fileCount;

    /** 固定安全说明。 */
    String message;

    /** 请求UTC到期时间。 */
    String expiresAt;

    /** 创建UTC时间。 */
    String createdAt;

    /** 完成UTC时间；未完成为空串。 */
    String completedAt;
}
