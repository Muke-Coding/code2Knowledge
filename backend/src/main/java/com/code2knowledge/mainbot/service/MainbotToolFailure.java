package com.code2knowledge.mainbot.service;

/** 工具安全失败跨越事务边界后转换为协议结果，确保业务回滚完成后再返回，租约鉴权异常不使用本类型。 */
public class MainbotToolFailure extends RuntimeException {
    /**
     * @param message 固定或领域安全错误，不包含设备原始异常。
     */
    public MainbotToolFailure(String message) {
        super(message);
    }
}
