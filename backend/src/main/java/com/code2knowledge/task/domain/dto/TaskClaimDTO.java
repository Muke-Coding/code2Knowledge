package com.code2knowledge.task.domain.dto;

import lombok.Getter;
import lombok.Setter;

/** 设备主动领取输入；逆向使用3支持Agent原始输出，兼容本地预检使用1，带来源定位的预检使用2。 */
@Getter
@Setter
public class TaskClaimDTO {
    /** 任务协议版本，支持范围按领取路由校验。 */
    private String version;

    /** 显式支持增量租约的新版运行时。 */
    private boolean incremental;
}
