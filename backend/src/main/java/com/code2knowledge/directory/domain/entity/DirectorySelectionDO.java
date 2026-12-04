package com.code2knowledge.directory.domain.entity;

import lombok.Getter;
import lombok.Setter;

/** 设备资料目录选择持久化事实；不保存设备绝对路径，完成后的选择供工单引用。 */
@Getter
@Setter
public class DirectorySelectionDO {
    /** 选择请求UUID。 */
    private String id;

    /** 企业UUID。 */
    private String tenantId;

    /** 所有者UUID。 */
    private String ownerId;

    /** 所有者设备UUID。 */
    private String deviceId;

    /** 平台资料类型来源UUID。 */
    private String sourceId;

    /** 创建时来源配置版本。 */
    private int sourceRevision;

    /** 当前状态。 */
    private String state;

    /** 所选目录内登记文件数。 */
    private int fileCount;

    /** 固定安全说明。 */
    private String message;
}
