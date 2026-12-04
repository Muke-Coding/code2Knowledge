package com.code2knowledge.authorization.domain.vo;

import lombok.Value;

/** 成员显式角色快照；可分配企业内置或自定义角色，不改变受保护的初始管理员身份。 */
@Value
public class MemberRolesVO {
    /** 成员角色分配版本，提交时原样回传以防覆盖。 */
    int revision;

    /** 已分配企业角色ID，空数组表示只保留基础身份。 */
    java.util.List<String> roleIds;
}
