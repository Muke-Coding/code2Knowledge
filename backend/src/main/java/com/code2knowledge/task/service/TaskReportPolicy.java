package com.code2knowledge.task.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.task.domain.dto.TaskReportDTO;
import com.code2knowledge.task.domain.entity.TaskDO;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 校验设备回传并生成平台允许的任务消息。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
class TaskReportPolicy {

    /**
     * @param input 设备报告
     * @throws ApiException 非允许字段400，不回显材料
     */
    void validateReport(TaskReportDTO input) {
        if (input.getFileCount() == null
                || input.getArchiveBytes() == null
                || input.getCommitId() == null
                || input.getArchiveSha256() == null
                || input.getFailureCode() == null) invalid();
        if ("SUCCEEDED".equals(input.getOutcome())) {
            if (!input.getCommitId().matches("([a-f0-9]{40}|[a-f0-9]{64})")
                    || !input.getArchiveSha256().matches("[a-f0-9]{64}")
                    || input.getFileCount() < 0
                    || input.getFileCount() > 100000
                    || input.getArchiveBytes() < 0
                    || input.getArchiveBytes() > 268435456L
                    || !input.getFailureCode().isEmpty()) invalid();
        } else if ("FAILED".equals(input.getOutcome())) {
            if (!input.getCommitId().isEmpty()
                    || !input.getArchiveSha256().isEmpty()
                    || input.getFileCount() != 0
                    || input.getArchiveBytes() != 0
                    || !("BINDING_REQUIRED".equals(input.getFailureCode())
                            || "SOURCE_CHANGED".equals(input.getFailureCode())
                            || "SOURCE_FETCH_FAILED".equals(input.getFailureCode())
                            || "SOURCE_FETCH_TIMEOUT".equals(input.getFailureCode())
                            || "SOURCE_FETCH_DNS".equals(input.getFailureCode())
                            || "SOURCE_FETCH_NETWORK".equals(input.getFailureCode())
                            || "SOURCE_FETCH_AUTH".equals(input.getFailureCode())
                            || "SOURCE_FETCH_BRANCH".equals(input.getFailureCode())
                            || "SOURCE_FETCH_TLS".equals(input.getFailureCode())
                            || "SOURCE_FETCH_NOT_FOUND".equals(input.getFailureCode())
                            || "SOURCE_FETCH_TOOL".equals(input.getFailureCode())
                            || "PREFLIGHT_FAILED".equals(input.getFailureCode())
                            || "REPOSITORY_INVALID".equals(input.getFailureCode())
                            || "MATERIALS_FAILED".equals(input.getFailureCode())
                            || "MATERIALS_LIMIT".equals(input.getFailureCode())
                            || "MATERIALS_UNSAFE".equals(input.getFailureCode())
                            || "MODEL_FAILED".equals(input.getFailureCode())
                            || "MODEL_OUTPUT_LIMIT".equals(input.getFailureCode())
                            || "EXECUTION_LOG_LIMIT".equals(input.getFailureCode())
                            || "EXECUTION_LOG_FAILED".equals(input.getFailureCode())
                            || "ASSET_VALIDATION_FAILED".equals(input.getFailureCode())
                            || "UPLOAD_FAILED".equals(input.getFailureCode())
                            || "CLI_UNAVAILABLE".equals(input.getFailureCode())
                            || "ANALYSIS_TIMEOUT".equals(input.getFailureCode()))) invalid();
        } else invalid();
    }

    /**
     * @param input 已校验报告
     * @param task 当前任务类型
     * @return 固定状态说明，不接收任意日志
     */
    String reportMessage(TaskReportDTO input, TaskDO task) {
        if ("SUCCEEDED".equals(input.getOutcome())) return "来源清单已接收；未执行逆向或发布";
        if ("BINDING_REQUIRED".equals(input.getFailureCode()))
            return "设备无法准备来源仓库，请检查本机 Git 权限和运行时目录";
        if ("SOURCE_CHANGED".equals(input.getFailureCode())) return "来源配置已变化，请刷新后重试";
        if ("SOURCE_FETCH_FAILED".equals(input.getFailureCode()))
            return "代码拉取失败：Git未提供可识别原因，请在设备检查仓库访问、分支和网络";
        if ("SOURCE_FETCH_TIMEOUT".equals(input.getFailureCode()))
            return "代码拉取超时：Git连接或操作超过时间预算，请检查设备网络、代理和远端服务后重试";
        if ("SOURCE_FETCH_DNS".equals(input.getFailureCode()))
            return "代码拉取失败：无法解析Git服务器域名，请检查设备DNS和网络";
        if ("SOURCE_FETCH_NETWORK".equals(input.getFailureCode()))
            return "代码拉取失败：连接中断、连接失败或远端无响应，请检查设备网络、代理和Git服务";
        if ("SOURCE_FETCH_AUTH".equals(input.getFailureCode()))
            return "代码拉取失败：Git认证或访问权限被拒绝，请在设备检查Git凭证或SSH权限";
        if ("SOURCE_FETCH_BRANCH".equals(input.getFailureCode()))
            return "代码拉取失败：指定分支不存在，请检查工单的分支配置";
        if ("SOURCE_FETCH_TLS".equals(input.getFailureCode()))
            return "代码拉取失败：TLS连接或证书校验失败，请检查设备证书、代理和Git服务";
        if ("SOURCE_FETCH_NOT_FOUND".equals(input.getFailureCode()))
            return "代码拉取失败：仓库不存在或当前身份不可见，请检查仓库地址和设备Git权限";
        if ("SOURCE_FETCH_TOOL".equals(input.getFailureCode()))
            return "代码拉取失败：设备无法启动Git，请检查Git安装、执行权限和服务PATH";
        if ("REPOSITORY_INVALID".equals(input.getFailureCode()))
            return "代码仓库本机校验失败，请检查仓库根目录及.git是否存在、归设备运行账号所有且不是链接或网络路径";
        if ("MATERIALS_FAILED".equals(input.getFailureCode()))
            return "原料准备失败，请检查设备资料目录是否可读、文件是否变化及所需文档转换器是否已安装";
        if ("MATERIALS_LIMIT".equals(input.getFailureCode()))
            return "原料超过设备处理预算，请拆分工单或选择更小的来源范围后重试";
        if ("MATERIALS_UNSAFE".equals(input.getFailureCode()))
            return "原料安全检查未通过，请在设备排查敏感内容；未向模型发送本次材料";
        if ("MODEL_OUTPUT_LIMIT".equals(input.getFailureCode()))
            return "模型产物协议超过单次调用16MiB额度，请缩小业务范围；诊断日志与产物额度相互独立";
        if ("EXECUTION_LOG_LIMIT".equals(input.getFailureCode()))
            return "执行日志超过平台8MiB或8192片额度，或设备诊断128MiB额度；请检查设备诊断记录后拆分任务";
        if ("EXECUTION_LOG_FAILED".equals(input.getFailureCode()))
            return "执行日志保存或回传失败，请检查设备磁盘权限、可用空间及平台连接";
        if ("MODEL_FAILED".equals(input.getFailureCode()))
            return "模型执行失败，请在设备检查所选 CLI 的登录状态、模型连接及上下文容量后重试";
        if ("ASSET_VALIDATION_FAILED".equals(input.getFailureCode()))
            return "模型产物未通过选材、覆盖或知识契约校验，未生成候选；请先检查设备上的校验诊断记录，再重试执行";
        if ("UPLOAD_FAILED".equals(input.getFailureCode()))
            return "成果上传未确认，请检查设备与平台连接，并先刷新任务状态以免重复执行";
        if ("CLI_UNAVAILABLE".equals(input.getFailureCode()))
            return "所选 CLI 不可用，请检查设备上的安装、登录与执行设置后重试";
        if ("ANALYSIS_TIMEOUT".equals(input.getFailureCode())) return "独立执行操作超时，请检查设备诊断后重试";
        return "PREFLIGHT".equals(task.getKind())
                ? "本地预检失败，请在设备检查分支、仓库或隔离限制"
                : "逆向执行失败，请在设备检查来源、材料限制、专用模型配置及产物契约";
    }

    /**
     * @throws ApiException 400，不回显设备输入
     */
    void invalid() {
        throw new ApiException(400, "INVALID_TASK", "任务协议字段不合法，请检查客户端与输入");
    }
}
