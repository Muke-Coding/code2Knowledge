package com.code2knowledge.identity.domain.dto;

import lombok.Getter;
import lombok.Setter;

/** 管理员创建普通成员的请求；部门与至少一个企业角色必填，基础身份始终为普通成员。 */
@Getter
@Setter
public class CreateMemberDTO {
    /** 主部门UUID，不为空，部门及全部上级须启用。 */
    private String departmentId;

    /** 初始角色UUID列表，至少一项、最多100项且不重复，仅允许本企业角色。 */
    private java.util.List<String> roleIds;

    /** 登录名，3到64位小写字母数字及点下划线横线，不为空。 */
    private String username;

    /** 显示名称，1到80字符，不为空。 */
    private String displayName;

    /** 仅本地账号提交16到72个ASCII字符的初始密码，企业账号必须为空，不得记录。 */
    private String password;

    /** 企业工号，保留前导零；未绑定为null。 */
    private String ldapUid;
}
