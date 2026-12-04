package com.code2knowledge.directory.domain.vo;

import lombok.Value;

/** 设备领取的目录选择请求；只含来源元数据，不含任何设备路径。 */
@Value
public class DirectorySelectionLeaseVO {
    /** 是否有待领取请求。 */
    boolean available;

    /** 请求UUID；无请求为空。 */
    String id;

    /** 平台资料来源UUID；无请求为空。 */
    String sourceId;

    /** 来源配置版本；无请求为0。 */
    int sourceRevision;

    /** 来源显示名称；无请求为空。 */
    String sourceName;

    /** 请求UTC到期时间；无请求为空。 */
    String expiresAt;
}
