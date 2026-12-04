package com.code2knowledge.catalog.domain.dto;

import lombok.Getter;
import lombok.Setter;

/** 系统资源授权请求，沿用catalog.read协议值；覆盖关联来源范围，不授予角色动作或已发布知识阅读权。 */
@Getter
@Setter
public class GrantDTO {
    /** 同企业账号UUID，不为空。 */
    private String memberId;
}
