package com.code2knowledge.catalog.domain.vo;

import lombok.Value;

/** 当前可见的系统元数据；系统资源授权覆盖关联来源，角色动作与已发布知识阅读仍分别校验。 */
@Value
public class SystemVO {
    /** 系统UUID，不为空。 */
    String id;

    /** 系统名称，不为空。 */
    String name;

    /** 描述，允许空字符串。 */
    String description;
}
