package com.code2knowledge.task.constant;

import com.code2knowledge.common.exception.ApiException;
import java.util.Arrays;

/** 平台执行CLI白名单；只选择适配器，不允许下发命令、账号或模型配置。 */
public final class ExecutionAgents {
    /** 历史未指定任务仅沿用设备原有配置，不根据当前安装改换模型。 */
    public static final String LEGACY_AGENT = "legacy";

    /** 禁止实例化，所有CLI输入由normalize统一校验。 */
    private ExecutionAgents() {}

    /**
     * @param value 用户选择的CLI；null兼容历史请求，空串和未知值拒绝
     * @return 固定CLI标识，不为空
     * @throws ApiException 未支持标识400
     */
    public static String normalize(String value) {
        if (value == null) return LEGACY_AGENT;
        String selected = value;
        if (!Arrays.asList("claude", "codex").contains(selected))
            throw new ApiException(400, "INVALID_AGENT", "请选择受支持的执行CLI");
        return selected;
    }
}
