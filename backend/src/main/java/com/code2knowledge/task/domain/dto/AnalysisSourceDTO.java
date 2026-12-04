package com.code2knowledge.task.domain.dto;

import lombok.Data;

/** 逆向来源选择；允许本次选择分支与仓库内路径；不允许本机绝对路径或凭证。 */
@Data
public class AnalysisSourceDTO {
    /** 平台来源UUID，必须逐项授权。 */
    private String sourceId;

    /** 用户明确选择的来源配置版本。 */
    private Integer revision;

    /** 本次稳定材料标识，代码对应repository，资料用于document_id前缀。 */
    private String alias;

    /** 可选本次代码分支，null或空串沿用来源默认；资料禁止填写。 */
    private String branch;

    /** 可选仓库内精确路径/目录，null或空数组为全仓库；资料目录选择时为空数组。 */
    private java.util.List<String> paths;

    /** 资料来源的设备目录选择UUID；代码或旧资料为null。 */
    private String directorySelectionId;
}
