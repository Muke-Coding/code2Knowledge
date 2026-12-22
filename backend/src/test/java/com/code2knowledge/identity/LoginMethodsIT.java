package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.security.LocalPrincipal;
import com.code2knowledge.identity.service.EnterpriseDirectory;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.platform.config.PlatformApplication;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** LDAP单登录验收使用隔离数据库和合成目录验证，不连接企业员工目录。 */
@SpringBootTest(
        classes = PlatformApplication.class,
        properties = {
            "C2K_LOCAL_LOGIN_ENABLED=false",
            "C2K_LDAP_LOGIN_ENABLED=true",
            "C2K_LDAP_URL=ldaps://directory.example:636"
        })
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class LoginMethodsIT {
    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate db;
    @Autowired private IdentityMapper accounts;
    @Autowired private IdentityService identity;
    @MockitoBean private EnterpriseDirectory directory;

    /** 已有成员首登、关闭方式的旧会话、并发认领和撤权不复活均必须在真实安全链成立。 */
    @Test
    void ldapOnlyBootstrapAndClosedLocalSessions() throws Exception {
        String tenant =
                db.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
        String first = "880" + Long.toString(System.nanoTime()).replace("-", "");
        String second = "881" + Long.toString(System.nanoTime()).replace("-", "");
        String third = "882" + Long.toString(System.nanoTime()).replace("-", "");
        String member = UUID.randomUUID().toString();
        assertEquals(
                0,
                db.queryForObject("SELECT count(*) FROM c2k_ldap_admin_bootstrap", Integer.class));
        when(directory.verify(anyString(), anyString())).thenReturn(true);
        try {
            mvc.perform(get("/api/v1/auth/methods"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.local").value(false))
                    .andExpect(jsonPath("$.ldap").value(true));
            for (String method : List.of("local", "legacy")) {
                var request =
                        post("/api/v1/auth/login")
                                .with(csrf())
                                .param("username", "admin")
                                .param("password", "Test-Only-Password-2026");
                if (method.equals("local")) request.param("method", method);
                mvc.perform(request).andExpect(status().isUnauthorized());
            }
            AccountDO admin = accounts.findByUsername("admin");
            LocalPrincipal principal = new LocalPrincipal(admin);
            var context = SecurityContextHolder.createEmptyContext();
            context.setAuthentication(
                    UsernamePasswordAuthenticationToken.authenticated(
                            principal, null, principal.getAuthorities()));
            // 设备后台代理身份不属于浏览器登录，不应受到本地登录开关影响。
            SecurityContextHolder.setContext(context);
            try {
                assertEquals(admin.getId(), identity.current().getId());
            } finally {
                SecurityContextHolder.clearContext();
            }
            MockHttpSession old = new MockHttpSession();
            old.setAttribute(
                    HttpSessionSecurityContextRepository.SPRING_SECURITY_CONTEXT_KEY, context);
            mvc.perform(get("/api/v1/auth/session").session(old))
                    .andExpect(status().isUnauthorized());
            when(directory.verify(eq(first), anyString())).thenReturn(false);
            attempt(first, 401);
            assertEquals(
                    0,
                    db.queryForObject(
                            "SELECT count(*) FROM c2k_ldap_admin_bootstrap", Integer.class));
            when(directory.verify(eq(first), anyString())).thenReturn(true);
            db.update(
                    "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role,ldap_uid) VALUES(?,?,?,'合成已有员工','!','MEMBER',?)",
                    member,
                    tenant,
                    first,
                    first);
            attempt(first, 200);
            assertEquals(1, administratorCount(tenant, member));
            // 一次性认领后撤销角色，重登不得重新提权。
            db.update("DELETE FROM c2k_member_role WHERE member_id=?", member);
            attempt(first, 200);
            assertEquals(0, administratorCount(tenant, member));
            assertEquals(
                    member,
                    db.queryForObject(
                            "SELECT member_id FROM c2k_ldap_admin_bootstrap WHERE tenant_id=?",
                            String.class,
                            tenant));
            db.update("DELETE FROM c2k_ldap_admin_bootstrap WHERE tenant_id=?", tenant);
            // 测试使用Java21虚拟线程并发登录，退出时关闭执行器，验证企业锁只产生一个管理员。
            try (var executor = Executors.newVirtualThreadPerTaskExecutor()) {
                var left =
                        executor.submit(
                                () -> {
                                    attempt(second, 200);
                                    return true;
                                });
                var right =
                        executor.submit(
                                () -> {
                                    attempt(third, 200);
                                    return true;
                                });
                assertTrue(left.get());
                assertTrue(right.get());
            }
            assertEquals(
                    1,
                    db.queryForObject(
                            "SELECT count(*) FROM c2k_member_role mr JOIN c2k_role r ON r.id=mr.role_id JOIN c2k_account a ON a.id=mr.member_id WHERE r.builtin_key='ADMIN' AND a.ldap_uid IN (?,?)",
                            Integer.class,
                            second,
                            third));
            assertEquals(
                    1,
                    db.queryForObject(
                            "SELECT count(*) FROM c2k_ldap_admin_bootstrap WHERE tenant_id=?",
                            Integer.class,
                            tenant));
        } finally {
            db.update("DELETE FROM c2k_ldap_admin_bootstrap WHERE tenant_id=?", tenant);
            db.update(
                    "DELETE FROM c2k_member_role WHERE member_id IN (SELECT id FROM c2k_account WHERE ldap_uid IN (?,?,?))",
                    first,
                    second,
                    third);
        }
    }

    private int administratorCount(String tenant, String member) {
        return db.queryForObject(
                "SELECT count(*) FROM c2k_member_role mr JOIN c2k_role r ON r.id=mr.role_id WHERE mr.tenant_id=? AND mr.member_id=? AND r.builtin_key='ADMIN'",
                Integer.class,
                tenant,
                member);
    }

    private void attempt(String uid, int status) throws Exception {
        mvc.perform(
                        post("/api/v1/auth/login")
                                .with(csrf())
                                .param("username", uid)
                                .param("password", "Synthetic-Directory-Password")
                                .param("method", "ldap"))
                .andExpect(status().is(status));
    }
}
