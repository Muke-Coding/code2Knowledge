package com.code2knowledge.knowledge.domain.dto;

import lombok.Data;

/** 独立知识授权；按主体与能力精确授予或撤销，不影响来源权限。 */
@Data
public class KnowledgeGrantDTO {
    /** MEMBER、ROLE或DEPARTMENT。 */
    private String subjectKind;

    /** 同企业主体UUID。 */
    private String subjectId;

    /** KNOWLEDGE或EVIDENCE。 */
    private String capability;

    /** 是否包含下级，仅部门有效。 */
    private boolean includeChildren;

    /** true授予，false撤销。 */
    private boolean allow;

    /** 集合控制版本，防止覆盖新授权。 */
    private Integer revision;
}
