package com.code2knowledge.gitlab.domain.dto;

import lombok.Data;

/** GitLab批量扫描及单根检查输入；只允许已关联目录内的固定提交，不接受远端地址或凭证。 */
@Data
public class GitLabSelectionDTO {
    /** 已选择知识根；null使用配置目录，空串仅允许配置根目录时使用。 */
    private String directory;

    /** 上次扫描的完整commit；首次扫描或旧单根检查可为空。 */
    private String commit;

    /** 上次扫描的配置版本；首次扫描可为空，后续分页及检查必填。 */
    private Integer revision;

    /** 扫描页码，从1开始；null等同1，不限制仓库总页数。 */
    private Integer page;
}
