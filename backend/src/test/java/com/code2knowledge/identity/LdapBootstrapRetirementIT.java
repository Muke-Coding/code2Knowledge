package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;

import com.code2knowledge.platform.config.PlatformApplication;
import java.util.UUID;
import javax.sql.DataSource;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceUtils;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

/** 真实V68脚本回归；夹具和脚本同事务回滚，不更改既有账号、角色或会话。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@Transactional
class LdapBootstrapRetirementIT {
    @Autowired private JdbcTemplate db;
    @Autowired private DataSource dataSource;

    /** 自动授予的管理员被回收，人工管理员及业务身份不变，无角色认领者补操作员。 */
    @Test
    void retiresOnlyClaimedAdministratorWithoutChangingOwnership() {
        String tenant =
                db.queryForObject(
                        "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
        String administrator =
                db.queryForObject(
                        "SELECT id FROM c2k_role WHERE tenant_id=? AND builtin_key='ADMIN'",
                        String.class,
                        tenant);
        String operator =
                db.queryForObject(
                        "SELECT id FROM c2k_role WHERE tenant_id=? AND builtin_key='OPERATOR'",
                        String.class,
                        tenant);
        String claimed = member(tenant),
                manual = member(tenant),
                session = UUID.randomUUID().toString();
        db.update("DELETE FROM c2k_ldap_admin_bootstrap WHERE tenant_id=?", tenant);
        db.update(
                "INSERT INTO c2k_ldap_admin_bootstrap(tenant_id,member_id) VALUES(?,?)",
                tenant,
                claimed);
        db.update("INSERT INTO c2k_member_role VALUES(?,?,?)", tenant, claimed, administrator);
        db.update("INSERT INTO c2k_member_role VALUES(?,?,?)", tenant, claimed, operator);
        db.update("INSERT INTO c2k_member_role VALUES(?,?,?)", tenant, manual, administrator);
        db.update(
                "INSERT INTO c2k_mainbot_session(id,tenant_id,owner_id,owner_version,device_id,agent_id,title) VALUES(?,?,?,7,?,'codex','迁移隔离会话')",
                session,
                tenant,
                claimed,
                UUID.randomUUID().toString());
        migrate();
        assertEquals(0, count(claimed, administrator));
        assertEquals(1, count(claimed, operator));
        assertEquals(1, count(manual, administrator));
        assertEquals(
                claimed,
                db.queryForObject(
                        "SELECT owner_id FROM c2k_mainbot_session WHERE id=?",
                        String.class,
                        session));
        assertEquals(
                7,
                db.queryForObject(
                        "SELECT owner_version FROM c2k_mainbot_session WHERE id=?",
                        Integer.class,
                        session));
        assertEquals(
                7,
                db.queryForObject(
                        "SELECT auth_version FROM c2k_account WHERE id=?", Integer.class, claimed));
        assertEquals(
                claimed,
                db.queryForObject(
                        "SELECT member_id FROM c2k_ldap_admin_bootstrap WHERE tenant_id=?",
                        String.class,
                        tenant));
        // 模拟认领者后续被移除所有其他角色，回收后仍有默认操作员可用。
        db.update("DELETE FROM c2k_member_role WHERE member_id=?", claimed);
        db.update("INSERT INTO c2k_member_role VALUES(?,?,?)", tenant, claimed, administrator);
        migrate();
        assertEquals(0, count(claimed, administrator));
        assertEquals(1, count(claimed, operator));
        assertEquals(1, count(manual, administrator));
    }

    private String member(String tenant) {
        String id = UUID.randomUUID().toString();
        String uid = "89" + Long.toUnsignedString(System.nanoTime());
        db.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role,ldap_uid,auth_version) VALUES(?,?,?,'迁移合成员工','!','MEMBER',?,7)",
                id,
                tenant,
                uid,
                uid);
        return id;
    }

    private int count(String member, String role) {
        return db.queryForObject(
                "SELECT count(*) FROM c2k_member_role WHERE member_id=? AND role_id=?",
                Integer.class,
                member,
                role);
    }

    private void migrate() {
        ScriptUtils.executeSqlScript(
                DataSourceUtils.getConnection(dataSource),
                new ClassPathResource("db/migration/V68__retire_ldap_administrator_bootstrap.sql"));
    }
}
