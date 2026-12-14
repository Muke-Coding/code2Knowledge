package com.code2knowledge.gitlab.domain.dto;

import lombok.Data;

/** 固定GitLab提交的导入输入；仍须映射全部来源，不能直接发布。 */
@Data
public class GitLabImportDTO {
    /** 预览返回的完整40或64位提交摘要，必填。 */
    private String commit;

    /** 预览时的关联版本，必填。 */
    private Integer revision;

    /** 扫描返回的知识根相对路径；null沿用关联目录，不得越过配置范围。 */
    private String directory;

    /** 全部包内来源到平台来源的显式映射，不能为空。 */
    private java.util.List<com.code2knowledge.candidate.domain.dto.CandidateSourceDTO> bindings;
}
