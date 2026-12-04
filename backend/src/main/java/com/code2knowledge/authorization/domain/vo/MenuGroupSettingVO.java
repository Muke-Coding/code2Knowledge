package com.code2knowledge.authorization.domain.vo;

import lombok.Value;

/** 企业菜单目录显示配置；目录不授予页面权限，排序和隐藏只影响导航呈现。 */
@Value
public class MenuGroupSettingVO {
    /** 固定目录标识，不能动态创建。 */
    String group;

    /** 当前目录显示名称。 */
    String title;

    /** 目录在侧栏中的升序位置。 */
    int sortOrder;

    /** 目录是否允许显示。 */
    boolean visible;

    /** 当前乐观版本。 */
    int revision;
}
