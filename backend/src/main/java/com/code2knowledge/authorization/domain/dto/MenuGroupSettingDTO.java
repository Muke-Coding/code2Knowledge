package com.code2knowledge.authorization.domain.dto;

import lombok.Data;

/** 菜单目录显示配置请求；只允许名称、排序、可见性和乐观版本。 */
@Data
public class MenuGroupSettingDTO {
    /** 目录名称，1至40字符。 */
    private String title;

    /** 目录升序位置，0至9999。 */
    private Integer sortOrder;

    /** 是否显示目录；隐藏不撤销页面动作或路由权限。 */
    private Boolean visible;

    /** 当前目录配置版本。 */
    private Integer revision;
}
