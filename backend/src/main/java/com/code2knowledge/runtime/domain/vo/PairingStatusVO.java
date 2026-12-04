package com.code2knowledge.runtime.domain.vo;

import lombok.Value;

/** 本人单次配对的兑换事实；不返回原码或设备凭证，不把其他配对的新设备当成本次成功。 */
@Value
public class PairingStatusVO {
    /** WAITING、PAIRED、EXPIRED；撤销、替换和过期统一失效。 */
    String state;

    /** 本次兑换出的设备UUID；未兑换或失效为空。 */
    String deviceId;
}
