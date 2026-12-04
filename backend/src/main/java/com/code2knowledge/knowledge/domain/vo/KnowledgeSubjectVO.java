package com.code2knowledge.knowledge.domain.vo;

import lombok.Value;

/** 知识授权主体选择摘要；仅知识授权管理员使用，不输出身份凭证或角色动作全集。 */
@Value
public class KnowledgeSubjectVO {
    /** 同企业主体UUID。 */
    String id;

    /** 成员、角色或部门显示名称。 */
    String name;
}
