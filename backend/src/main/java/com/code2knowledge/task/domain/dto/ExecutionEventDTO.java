package com.code2knowledge.task.domain.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import lombok.Getter;
import lombok.Setter;

/** 逆向设备Agent输出输入；以当前租约校验身份，仅接受有界原始字节的Base64片段。 */
@Getter
@Setter
public class ExecutionEventDTO {
    /** 当前执行尝试UUID，不能为空。 */
    private String attemptId;

    /** 当前租约UUID，仅由设备持有，不返回浏览器。 */
    private String leaseId;

    /** 当前尝试序号，必须与服务端一致。 */
    private Integer fence;

    /** 当前尝试内从1递增的片段序号；同序号重传保持幂等。 */
    private Integer sequence;

    /** stdout为Agent语义事件，stderr只读兼容历史诊断，runtime记录设备固定操作日志。 */
    private String stream;

    /** 日志字节的标准Base64，解码后1至4096字节，避免数据库NUL与UTF8边界损失。 */
    private String data;

    /**
     * 仅接受声明的输出传输字段；不保存未知字段，正文仅通过data原样传输。
     *
     * @param name 未注册字段名，不回显内容
     * @param value 未注册字段值，可为空且不存储
     * @throws IllegalArgumentException 出现任何未注册字段时触发，HTTP转换为400
     */
    @JsonAnySetter
    public void rejectUnknown(String name, Object value) {
        throw new IllegalArgumentException("Agent输出不接受额外字段");
    }
}
