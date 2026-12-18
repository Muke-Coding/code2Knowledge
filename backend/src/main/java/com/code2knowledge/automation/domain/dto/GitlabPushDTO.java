package com.code2knowledge.automation.domain.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import lombok.Getter;
import lombok.Setter;

/** 推送只绑定仓库身份和分支变更，跳过提交详情、人员信息及其他全部字段。 */
@Getter
@Setter
@JsonIgnoreProperties(ignoreUnknown = true)
public class GitlabPushDTO {
    /** Git 分支全名。 */
    private String ref;

    /** 前一提交。 */
    private String before;

    /** 推送目标，仅用于去重，绝不作为任务基准。 */
    private String after;

    /** 仅含项目地址的元数据。 */
    private GitlabProjectDTO project;
}
