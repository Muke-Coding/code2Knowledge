package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 知识集合当前独立授权记录，仅授权管理员可读。 */
@Value
public class KnowledgeGrantVO {
    /** MEMBER 或 ROLE。 */
    String subjectKind;

    /** 同企业主体UUID。 */
    String subjectId;

    /** 主体当前名称；已不存在显示固定说明。 */
    String subjectName;

    /** KNOWLEDGE或EVIDENCE。 */
    String capability;

    /** 旧契约兼容标记，固定为否。 */
    boolean includeChildren;
}
