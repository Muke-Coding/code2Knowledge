package com.code2knowledge.directory.domain.dto;

import lombok.Data;

/** 创建设备资料目录选择请求；只引用已授权资料与本人设备，不包含本机路径。 */
@Data
public class CreateDirectorySelectionDTO {
    /** 当前所有者设备UUID。 */
    private String deviceId;

    /** 平台资料类型来源UUID。 */
    private String sourceId;

    /** 用户确认的当前来源配置版本。 */
    private Integer revision;
}
