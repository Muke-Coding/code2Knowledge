package com.code2knowledge.gitlab.domain.dto;

import lombok.Data;

/** 知识集合的GitLab关联输入；不接受地址、令牌或任意本机文件路径。 */
@Data
public class GitLabBindingDTO {
    /** 部署端登记的企业连接标识；必填。 */
    private String profileId;

    /** GitLab数字项目ID，不接受任意URL。 */
    private String projectId;

    /** 导入及回写基线分支，必填。 */
    private String branch;

    /** 仓库内知识根目录，空串表示专用知识仓库根。 */
    private String directory;

    /** 当前关联版本；首次保存为0，必填。 */
    private Integer revision;
}
