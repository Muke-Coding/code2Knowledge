package com.code2knowledge.identity;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.code2knowledge.platform.config.PlatformApplication;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** 删除功能真实数据库验收；仅合成数据，验证独立权限、引用保护、墓碑和旧地址失效，不执行物理清理。 */
@SpringBootTest(classes = PlatformApplication.class)
@ActiveProfiles("platform")
@AutoConfigureMockMvc
class DeletionIT {
    /** 完整HTTP安全链与会话。 */
    @Autowired private MockMvc mvc;

    /** 仅测试建数与断言SQL，生产不使用。 */
    @Autowired private JdbcTemplate db;

    /** 每次认证重读数据库，测试墓碑后的凭证拒绝。 */
    @Autowired private com.code2knowledge.mcp.service.McpAccessService mcpAccess;

    /** 接入存储端口，验证列表排除及乐观锁竞争。 */
    @Autowired private com.code2knowledge.mcp.mapper.McpMapper mcpMapper;

    /**
     * @param name 合成登录名
     * @return 已认证会话
     * @throws Exception 登录断言失败
     */
    private MockHttpSession login(String name) throws Exception {
        return (MockHttpSession)
                mvc.perform(
                                post("/api/v1/auth/login")
                                        .with(csrf())
                                        .with(
                                                request -> {
                                                    request.setRemoteAddr("10.94.0.1");
                                                    return request;
                                                })
                                        .param("username", name)
                                        .param("password", "Test-Only-Password-2026"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getRequest()
                        .getSession(false);
    }

    /**
     * @return 管理员所属测试企业UUID，无空值
     */
    private String tenant() {
        return db.queryForObject(
                "SELECT tenant_id FROM c2k_account WHERE username='admin'", String.class);
    }

    /**
     * MCP删除需独立授权和CSRF；拒绝陈旧版本、跨企业及重复删除，墓碑立即废弃凭证但保留审计。
     *
     * @throws Exception HTTP或数据库断言失败
     */
    @Test
    void mcpDeletionAuthorizationAndCredentialInvalidation() throws Exception {
        MockHttpSession admin = login("admin");
        String id = UUID.randomUUID().toString();
        String tokenHash = com.code2knowledge.mcp.service.McpAccessService.hash(id);
        db.update(
                "INSERT INTO c2k_mcp_endpoint(id,tenant_id,name,token_hash,tools,expires_at) VALUES(?,?,?,?,'[]',now()+interval '1 hour')",
                id,
                tenant(),
                "删除测试接入",
                tokenHash);
        String member = UUID.randomUUID().toString(), username = "mcp-delete-" + member;
        String role = UUID.randomUUID().toString();
        db.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'接入管理员',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
                member,
                username);
        db.update(
                "INSERT INTO c2k_role(id,tenant_id,name,description) VALUES(?,?,?,'')",
                role,
                tenant(),
                role);
        db.update(
                "INSERT INTO c2k_role_permission(role_id,permission_code) VALUES(?,'knowledge.mcp.manage')",
                role);
        db.update(
                "INSERT INTO c2k_member_role(tenant_id,member_id,role_id) VALUES(?,?,?)",
                tenant(),
                member,
                role);
        MockHttpSession manager = login(username);
        String path = "/api/v1/mcp-endpoints/" + id + "/removal";
        mvc.perform(delete(path).param("revision", "0").session(manager).with(csrf()))
                .andExpect(status().isForbidden());
        mvc.perform(delete(path).param("revision", "0").session(admin))
                .andExpect(status().isForbidden());
        mvc.perform(delete(path).param("revision", "1").session(admin).with(csrf()))
                .andExpect(status().isConflict());
        // 已撤销接入同样可清理；认证和列表都必须排除墓碑。
        db.update("UPDATE c2k_mcp_endpoint SET enabled=false WHERE id=?", id);
        mvc.perform(delete(path).param("revision", "0").session(admin).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(delete(path).param("revision", "0").session(admin).with(csrf()))
                .andExpect(status().isNotFound());
        mvc.perform(
                        post("/api/v1/mcp-endpoints/" + id + "/rotate")
                                .param("revision", "1")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isNotFound());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mcp_endpoint WHERE id=? AND deleted_at IS NOT NULL AND NOT enabled",
                        Integer.class,
                        id));
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_audit WHERE event='mcp.deleted' AND target_id=?",
                        Integer.class,
                        id));
        assertEquals(
                401,
                assertThrows(
                                com.code2knowledge.common.exception.ApiException.class,
                                () -> mcpAccess.authenticate(tokenHash))
                        .getStatus());
        assertNull(mcpMapper.one(tenant(), id));
        assertFalse(mcpMapper.list(tenant(), 0).stream().anyMatch(row -> row.getId().equals(id)));
        String foreignTenant = UUID.randomUUID().toString(), foreign = UUID.randomUUID().toString();
        db.update("INSERT INTO c2k_tenant(id,name) VALUES(?,?)", foreignTenant, foreignTenant);
        db.update(
                "INSERT INTO c2k_mcp_endpoint(id,tenant_id,name,token_hash,tools,expires_at) VALUES(?,?,?,?,'[]',now()+interval '1 hour')",
                foreign,
                foreignTenant,
                foreign,
                foreign);
        mvc.perform(
                        delete("/api/v1/mcp-endpoints/" + foreign + "/removal")
                                .param("revision", "0")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isNotFound());
        String live = UUID.randomUUID().toString();
        db.update(
                "INSERT INTO c2k_mcp_endpoint(id,tenant_id,name,token_hash,tools,expires_at) VALUES(?,?,?,?,'[]',now()+interval '1 hour')",
                live,
                tenant(),
                "有效接入删除",
                live);
        mvc.perform(
                        delete("/api/v1/mcp-endpoints/" + live + "/removal")
                                .param("revision", "0")
                                .session(admin)
                                .with(csrf()))
                .andExpect(status().isNoContent());
        assertEquals(
                401,
                assertThrows(
                                com.code2knowledge.common.exception.ApiException.class,
                                () -> mcpAccess.authenticate(live))
                        .getStatus());
        assertEquals(
                0,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_mcp_endpoint WHERE id=? AND enabled",
                        Integer.class,
                        live));
    }

    /**
     * 删除与轮换竞争同一版本时仅一方提交；Java21虚拟线程仅用于并发测试，try资源块关闭线程池。
     *
     * @throws Exception 并发任务或数据库断言失败
     */
    @Test
    void mcpDeleteAndRotateShareRevisionGuard() throws Exception {
        String id = UUID.randomUUID().toString(), tenant = tenant();
        db.update(
                "INSERT INTO c2k_mcp_endpoint(id,tenant_id,name,token_hash,tools,expires_at) VALUES(?,?,?,?,'[]',now()+interval '1 hour')",
                id,
                tenant,
                id,
                id);
        java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(2);
        java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
        try (java.util.concurrent.ExecutorService pool =
                java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            // 同时释放两项写入，验证数据库条件更新而非进程内状态决定唯一获胜方。
            java.util.concurrent.Future<Integer> deletion =
                    pool.submit(
                            () -> {
                                ready.countDown();
                                start.await();
                                return mcpMapper.delete(tenant, id, 0);
                            });
            java.util.concurrent.Future<Integer> rotation =
                    pool.submit(
                            () -> {
                                ready.countDown();
                                start.await();
                                return mcpMapper.change(tenant, id, 0, "rotated-" + id, true);
                            });
            assertTrue(ready.await(5, java.util.concurrent.TimeUnit.SECONDS));
            start.countDown();
            assertEquals(
                    1,
                    deletion.get(10, java.util.concurrent.TimeUnit.SECONDS)
                            + rotation.get(10, java.util.concurrent.TimeUnit.SECONDS));
        } finally {
            start.countDown();
        }
    }

    /**
     * 系统有来源时不可删；先删来源再删系统，旧UUID不可读取，数据库保留审计对象。
     *
     * @throws Exception HTTP断言失败
     */
    @Test
    void sourceAndSystemReferenceGuards() throws Exception {
        MockHttpSession session = login("admin");
        String system = UUID.randomUUID().toString(), source = UUID.randomUUID().toString();
        db.update(
                "INSERT INTO c2k_system(id,tenant_id,name,description) VALUES(?,?,?,'')",
                system,
                tenant(),
                system);
        db.update(
                "INSERT INTO c2k_source(id,tenant_id,name,kind,locator,branch) VALUES(?,?,?,'REPOSITORY',?,'main')",
                source,
                tenant(),
                source,
                "https://example.invalid/" + source);
        db.update(
                "INSERT INTO c2k_source_system(tenant_id,source_id,system_id) VALUES(?,?,?)",
                tenant(),
                source,
                system);
        mvc.perform(
                        put("/api/v1/systems/" + system)
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content(
                                        "{\"name\":\" 新名称%s \",\"description\":\"修改说明\"}"
                                                .formatted(system)))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/systems/" + system).session(session))
                .andExpect(
                        org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath(
                                        "$.name")
                                .value("新名称" + system));
        mvc.perform(delete("/api/v1/systems/" + system).session(session))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/v1/systems/" + system).session(session).with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(
                        delete("/api/v1/sources/" + source)
                                .param("revision", "1")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(
                        delete("/api/v1/sources/" + source)
                                .param("revision", "0")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/sources/" + source).session(session))
                .andExpect(status().isNotFound());
        mvc.perform(delete("/api/v1/systems/" + system).session(session).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/systems/" + system).session(session))
                .andExpect(status().isNotFound());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_source WHERE id=? AND deleted_at IS NOT NULL",
                        Integer.class,
                        source));
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_system WHERE id=? AND deleted_at IS NOT NULL",
                        Integer.class,
                        system));
    }

    /**
     * 草稿删除不允许陈旧版本，也不可借原UUID保存恢复；集合删除保留对象但旧地址立即失效。
     *
     * @throws Exception HTTP断言失败
     */
    @Test
    void draftAndCollectionTombstones() throws Exception {
        MockHttpSession session = login("admin");
        String work = UUID.randomUUID().toString(), collection = UUID.randomUUID().toString();
        mvc.perform(
                        put("/api/v1/workorders/" + work)
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"revision\":0,\"definition\":{\"name\":\"删除合成草稿\"}}"))
                .andExpect(status().isOk());
        mvc.perform(
                        delete("/api/v1/workorders/" + work)
                                .param("revision", "1")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(
                        delete("/api/v1/workorders/" + work)
                                .param("revision", "0")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/workorders/" + work).session(session))
                .andExpect(status().isNotFound());
        mvc.perform(
                        put("/api/v1/workorders/" + work)
                                .session(session)
                                .with(csrf())
                                .contentType("application/json")
                                .content("{\"revision\":0,\"definition\":{\"name\":\"不能恢复\"}}"))
                .andExpect(status().isNotFound());
        db.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant(),
                collection);
        mvc.perform(
                        delete("/api/v1/knowledge/" + collection)
                                .param("revision", "0")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/knowledge/" + collection).session(session))
                .andExpect(status().isNotFound());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_collection WHERE id=? AND deleted_at IS NOT NULL",
                        Integer.class,
                        collection));
    }

    /**
     * 未分配动作成员无法调用任何新增删除接口；删除普通成员会失效旧会话且初始管理员不可删。
     *
     * @throws Exception HTTP或会话断言失败
     */
    @Test
    void explicitPermissionsAndMemberSessionRevocation() throws Exception {
        String member = UUID.randomUUID().toString(), username = "delete-" + member;
        db.update(
                "INSERT INTO c2k_account(id,tenant_id,username,display_name,password_hash,role) SELECT ?,tenant_id,?,'删除测试成员',password_hash,'MEMBER' FROM c2k_account WHERE username='admin'",
                member,
                username);
        MockHttpSession ordinary = login(username), admin = login("admin");
        for (String path :
                new String[] {
                    "systems", "sources", "workorders", "candidates", "knowledge", "members"
                })
            mvc.perform(
                            delete("/api/v1/" + path + "/" + member)
                                    .param("revision", "0")
                                    .session(ordinary)
                                    .with(csrf()))
                    .andExpect(status().isForbidden());
        String adminId =
                db.queryForObject(
                        "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        mvc.perform(delete("/api/v1/members/" + adminId).session(admin).with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(delete("/api/v1/members/" + member).session(admin).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/auth/session").session(ordinary))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/api/v1/auth/login")
                                .with(csrf())
                                .with(
                                        request -> {
                                            request.setRemoteAddr("10.94.0.1");
                                            return request;
                                        })
                                .param("username", username)
                                .param("password", "Test-Only-Password-2026"))
                .andExpect(status().isUnauthorized());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_account WHERE id=? AND deleted_at IS NOT NULL AND NOT enabled",
                        Integer.class,
                        member));
    }

    /**
     * 待审核和发布引用阻止候选删除；审核历史保留，停止集合发布是删除前置条件。
     *
     * @throws Exception 建数或接口断言失败
     */
    @Test
    void candidateReviewAndPublicationGuards() throws Exception {
        MockHttpSession session = login("admin");
        String tenant = tenant(),
                owner =
                        db.queryForObject(
                                "SELECT id FROM c2k_account WHERE username='admin'", String.class);
        String device = UUID.randomUUID().toString(),
                candidate = UUID.randomUUID().toString(),
                review = UUID.randomUUID().toString(),
                collection = UUID.randomUUID().toString(),
                release = UUID.randomUUID().toString();
        db.update(
                "INSERT INTO c2k_device(id,tenant_id,owner_id,owner_version,name,os,arch,version,token_hash,expires_at) VALUES(?,?,?,0,'合成删除设备','test','test','1',?,now()+interval '1 hour')",
                device,
                tenant,
                owner,
                UUID.randomUUID().toString());
        db.update(
                "INSERT INTO c2k_candidate(id,tenant_id,owner_id,device_id,request_id,digest,archive_sha256,archive_bytes,report) VALUES(?,?,?,?,?,'digest','archive',0,'{}')",
                candidate,
                tenant,
                owner,
                device,
                UUID.randomUUID().toString());
        db.update(
                "INSERT INTO c2k_review(id,tenant_id,candidate_id,digest,submitter_id,reviewer_id,method,request_id) VALUES(?,?,?,'digest',?,?,'SELF',?)",
                review,
                tenant,
                candidate,
                owner,
                owner,
                UUID.randomUUID().toString());
        mvc.perform(delete("/api/v1/candidates/" + candidate).session(session).with(csrf()))
                .andExpect(status().isConflict());
        db.update("UPDATE c2k_review SET state='CONFIRMED' WHERE id=?", review);
        db.update(
                "INSERT INTO c2k_knowledge_collection(id,tenant_id,name) VALUES(?,?,?)",
                collection,
                tenant,
                collection);
        db.update(
                "INSERT INTO c2k_knowledge_release(id,tenant_id,collection_id,candidate_id,review_id,digest,state,expected_revision,actor_id) VALUES(?,?,?,?,?,'digest','READY',0,?)",
                release,
                tenant,
                collection,
                candidate,
                review,
                owner);
        db.update(
                "UPDATE c2k_knowledge_collection SET active_release_id=? WHERE id=?",
                release,
                collection);
        mvc.perform(
                        delete("/api/v1/knowledge/" + collection)
                                .param("revision", "0")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(delete("/api/v1/candidates/" + candidate).session(session).with(csrf()))
                .andExpect(status().isConflict());
        db.update(
                "UPDATE c2k_knowledge_collection SET active_release_id=NULL WHERE id=?",
                collection);
        mvc.perform(
                        delete("/api/v1/knowledge/" + collection)
                                .param("revision", "0")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(delete("/api/v1/candidates/" + candidate).session(session).with(csrf()))
                .andExpect(status().isConflict());
        String unreferenced = UUID.randomUUID().toString();
        db.update(
                "INSERT INTO c2k_candidate(id,tenant_id,owner_id,device_id,request_id,digest,archive_sha256,archive_bytes,report) VALUES(?,?,?,?,?,'digest','archive',0,'{}')",
                unreferenced,
                tenant,
                owner,
                device,
                UUID.randomUUID().toString());
        mvc.perform(delete("/api/v1/candidates/" + unreferenced).session(session).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/candidates/" + unreferenced).session(session))
                .andExpect(status().isNotFound());
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_review WHERE id=?", Integer.class, review));
        assertEquals(
                1,
                db.queryForObject(
                        "SELECT count(*) FROM c2k_knowledge_release WHERE id=?",
                        Integer.class,
                        release));
    }

    /**
     * 已删除系统的历史部门授权不永久阻塞部门清理，权限引用与资源墓碑一致。
     *
     * @throws Exception 接口或数据库断言失败
     */
    @Test
    void deletedResourceDoesNotStrandDepartment() throws Exception {
        MockHttpSession session = login("admin");
        String system = UUID.randomUUID().toString(), department = UUID.randomUUID().toString();
        db.update(
                "INSERT INTO c2k_system(id,tenant_id,name,description) VALUES(?,?,?,'')",
                system,
                tenant(),
                system);
        db.update(
                "INSERT INTO c2k_department(id,tenant_id,name) VALUES(?,?,?)",
                department,
                tenant(),
                department);
        db.update(
                "INSERT INTO c2k_department_grant(tenant_id,department_id,resource_kind,resource_id,source_revision,include_children) VALUES(?,?,'SYSTEM',?,0,false)",
                tenant(),
                department,
                system);
        mvc.perform(
                        delete("/api/v1/departments/" + department)
                                .param("revision", "0")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isConflict());
        mvc.perform(delete("/api/v1/systems/" + system).session(session).with(csrf()))
                .andExpect(status().isNoContent());
        mvc.perform(
                        delete("/api/v1/departments/" + department)
                                .param("revision", "0")
                                .session(session)
                                .with(csrf()))
                .andExpect(status().isNoContent());
    }
}
