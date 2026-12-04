package com.code2knowledge.task.domain.vo;

import lombok.Value;

/** 逆向来源快照；仅本人及设备协议使用，当前授权仍须逐次重查。 */
@Value
public class AnalysisSourceVO {
    /** 平台来源UUID。 */
    String sourceId;

    /** 创建时来源配置版本。 */
    Integer revision;

    /** 本次唯一材料标识。 */
    String alias;

    /** REPOSITORY或DOCUMENT，取服务器来源事实。 */
    String kind;

    /** 创建时明确分支；资料为空。 */
    String branch;

    /** 资料相对定位或无凭证远端URL；不上传设备绝对路径。 */
    String locator;

    /** 明确仓库内相对路径，空数组表示整个提交；资料目录选择时为空数组。 */
    java.util.List<String> paths;

    /** 资料来源的设备目录选择UUID；代码或旧资料为空串。 */
    String directorySelectionId;
}
