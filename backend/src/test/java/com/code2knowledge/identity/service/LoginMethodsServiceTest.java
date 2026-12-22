package com.code2knowledge.identity.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;

/** 登录策略配置失败必须拒绝启动，不能把错误配置解释成匿名开放。 */
class LoginMethodsServiceTest {
    @Test
    void requiresOneMethodAndValidFlags() {
        EnterpriseDirectory directory = mock(EnterpriseDirectory.class);
        MockEnvironment environment =
                new MockEnvironment()
                        .withProperty("C2K_LOCAL_LOGIN_ENABLED", "false")
                        .withProperty("C2K_LDAP_LOGIN_ENABLED", "false");
        assertThrows(
                IllegalStateException.class, () -> new LoginMethodsService(environment, directory));
        environment.setProperty("C2K_LOCAL_LOGIN_ENABLED", "yes");
        assertThrows(
                IllegalStateException.class, () -> new LoginMethodsService(environment, directory));
    }

    @Test
    void defaultsAndExplicitDisable() {
        EnterpriseDirectory directory = mock(EnterpriseDirectory.class);
        MockEnvironment environment = new MockEnvironment();
        var local = new LoginMethodsService(environment, directory);
        assertTrue(local.available().get("local"));
        assertFalse(local.available().get("ldap"));
        assertThrows(
                com.code2knowledge.common.exception.ApiException.class,
                () -> local.requireEnabled(true));
        environment.setProperty("C2K_LDAP_URL", "ldaps://directory.example:636");
        assertTrue(new LoginMethodsService(environment, directory).available().get("ldap"));
        verify(directory).requireConfigured();
        environment.setProperty("C2K_LDAP_LOGIN_ENABLED", "false");
        assertFalse(new LoginMethodsService(environment, directory).available().get("ldap"));
    }
}
