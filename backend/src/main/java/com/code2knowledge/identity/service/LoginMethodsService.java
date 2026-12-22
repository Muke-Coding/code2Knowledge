package com.code2knowledge.identity.service;

import com.code2knowledge.common.exception.ApiException;
import java.util.Map;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Service;

/** 部署级登录策略；启动时校验至少一种认证可用，关闭的方式也不能复用旧浏览器会话。 */
@Service
@Profile("platform")
public class LoginMethodsService {
    private final boolean local;
    private final boolean ldap;

    /**
     * @param environment 部署环境，只读取开关，不接收请求覆盖
     * @param directory LDAP配置校验器；显式启用却缺少安全连接配置时拒绝启动
     * @throws IllegalStateException 开关非法或全部关闭
     */
    public LoginMethodsService(Environment environment, EnterpriseDirectory directory) {
        local = flag(environment, "C2K_LOCAL_LOGIN_ENABLED", true);
        ldap =
                flag(
                        environment,
                        "C2K_LDAP_LOGIN_ENABLED",
                        !environment.getProperty("C2K_LDAP_URL", "").isBlank());
        if (!local && !ldap) throw new IllegalStateException("本地登录和LDAP登录必须至少开启一种");
        if (ldap) directory.requireConfigured();
    }

    private boolean flag(Environment environment, String key, boolean fallback) {
        String value = environment.getProperty(key, "").trim();
        if (value.isEmpty()) return fallback;
        if (!value.equalsIgnoreCase("true") && !value.equalsIgnoreCase("false"))
            throw new IllegalStateException(key + "只接受true或false");
        return Boolean.parseBoolean(value);
    }

    /**
     * @return 可公开的认证方式开关，不包含目录地址或凭证
     */
    public Map<String, Boolean> available() {
        return Map.of("local", local, "ldap", ldap);
    }

    /**
     * @return 仅启用LDAP时允许一次性首登管理员引导
     */
    public boolean ldapOnly() {
        return ldap && !local;
    }

    /**
     * @param enterprise 是否使用LDAP身份 @throws ApiException 对应方式关闭时拒绝认证或会话访问
     */
    public void requireEnabled(boolean enterprise) {
        if (!(enterprise ? ldap : local))
            throw new ApiException(401, "LOGIN_METHOD_DISABLED", "此登录方式已关闭，请使用已启用的登录方式");
    }
}
