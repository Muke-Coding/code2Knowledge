package com.code2knowledge.runtime.domain.vo;

import lombok.Value;

/** 本人设备的安全CLI清单；离线时仍为最后一次探测事实，不表示当前运行或登录。 */
@Value
public class AgentInventoryVO {
    /** 固定清单JSON文本，由服务端输入验证；不含路径或账号。 */
    String agents;

    /** 最近服务端扫描时间，未扫描为空字符串。 */
    String scannedAt;
}
