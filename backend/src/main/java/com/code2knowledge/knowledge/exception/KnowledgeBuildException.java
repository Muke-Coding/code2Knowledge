package com.code2knowledge.knowledge.exception;

/** 发布构建的受控失败；只携带固定错误码与安全位置，不包装原始正文或底层异常消息。 */
public class KnowledgeBuildException extends RuntimeException {
    /**
     * @param code 固定构建错误码，不接收包内字段值
     * @param location 经过白名单限制的文件及条目位置，空串表示无具体位置
     * @param reason 固定中文恢复提示，不含源码或凭证
     */
    public KnowledgeBuildException(String code, String location, String reason) {
        super("[" + code + "] " + (location.isEmpty() ? "" : location + "：") + reason);
    }
}
