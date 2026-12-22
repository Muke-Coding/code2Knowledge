package com.code2knowledge.authorization.domain.vo;

import lombok.Value;

/** 角色公开视图；内置及自定义企业角色统一展示；均可编辑，内置不可删除。 */
@Value
public class RoleVO {
    /** 企业角色UUID，历史模板标识不对外暴露。 */
    String id;

    /** 同企业角色名称，不为空。 */
    String name;

    /** 职责说明，允许空字符串。 */
    String description;

    /** 内置角色为真，允许编辑权限和分配，禁止删除。 */
    boolean builtIn;

    /** 内置管理员角色为真，动作始终覆盖全部已实现权限。 */
    boolean administrator;

    /** 角色并发编辑版本，从0递增。 */
    int revision;

    /** 角色动作集合，无动作为空数组。 */
    java.util.List<String> permissions;
}
