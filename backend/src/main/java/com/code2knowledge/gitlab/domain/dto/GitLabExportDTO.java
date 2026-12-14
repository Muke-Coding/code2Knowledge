package com.code2knowledge.gitlab.domain.dto;

import lombok.Data;

/** 已发布知识包的显式回写输入；不回写未审核候选。 */
@Data
public class GitLabExportDTO {
    /** 当前激活的完整发布版本UUID，必填。 */
    private String releaseId;

    /** 该发布快照中的稳定知识包UUID，必填。 */
    private String packageId;

    /** 当前GitLab关联版本，必填。 */
    private Integer revision;
}
