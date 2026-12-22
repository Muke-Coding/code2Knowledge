package com.code2knowledge.identity.controller;

import com.code2knowledge.identity.service.LoginMethodsService;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** 未登录页面的认证方式发现入口，不公开企业目录配置。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
public class LoginMethodsController {
    private final LoginMethodsService methods;

    /**
     * @return GET公开只读登录开关；无会话或CSRF前提，无副作用，不含敏感配置
     */
    @GetMapping("/api/v1/auth/methods")
    public Map<String, Boolean> available() {
        return methods.available();
    }
}
