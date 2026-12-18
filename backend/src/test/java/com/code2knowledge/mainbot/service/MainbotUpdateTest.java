package com.code2knowledge.mainbot.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.incremental.service.IncrementalService;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.service.SystemKnowledgeService;
import com.code2knowledge.mainbot.domain.entity.MainbotSessionDO;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/** 验证 Main Bot 不信任模型提供的设备与包：必须精确确认本系统的基准和检查结果。 */
@ExtendWith(MockitoExtension.class)
class MainbotUpdateTest {
    /** 固定会话的系统。 */
    @Mock private SystemKnowledgeService systems;

    /** 仅替代数据库调用，工具层仍执行精确校验。 */
    @Mock private IncrementalService incremental;

    /** 业务动作验证。 */
    @Mock private IdentityService identity;

    @org.mockito.Spy
    private MainbotToolArguments arguments =
            new MainbotToolArguments(null, new com.fasterxml.jackson.databind.ObjectMapper());

    /** 真实提案、确认与作用域限制。 */
    @InjectMocks private MainbotToolService tools;

    /**
     * @throws Exception 调用已授权状态查询失败时测试失败
     */
    @Test
    void onlyConfirmedMatchingSnapshotExecutes() throws Exception {
        MainbotSessionDO session = new MainbotSessionDO();
        session.setSystemId("system");
        session.setDeviceId("mine");
        session.setAgentId("codex");
        when(systems.get("system"))
                .thenReturn(new KnowledgeCollectionVO("collection", "name", "version", 1));
        Map<String, Object> item =
                new HashMap<>(
                        Map.of(
                                "packageId",
                                "pack",
                                "name",
                                "价格",
                                "originReleaseId",
                                "release",
                                "state",
                                "CHANGED",
                                "checkedAt",
                                "time"));
        when(incremental.status("collection")).thenReturn(List.of(item));
        assertTrue(tools.write("check_knowledge_updates"));
        assertTrue(tools.write("update_knowledge"));
        assertEquals(
                List.of(item),
                tools.read(session, "list_knowledge_updates", Map.of()).get("items"));
        Map<String, Object> args =
                new HashMap<>(
                        Map.of(
                                "packageId",
                                "pack",
                                "packageName",
                                "价格",
                                "originReleaseId",
                                "release"));
        tools.validateWrite(session, "check_knowledge_updates", args);
        args.put("checkedAt", "time");
        tools.validateWrite(session, "update_knowledge", args);
        verify(incremental, never()).run(any(), any(), any(), any(), any(), any());
        args.put("deviceId", "theirs");
        assertThrows(
                ApiException.class,
                () -> tools.executeWrite(session, "id", "update_knowledge", args));
        args.remove("deviceId");
        tools.executeWrite(session, "id", "update_knowledge", args);
        verify(incremental).run("collection", "pack", "mine", "codex", "UPDATE", "id");
        item.put("checkedAt", "next");
        assertThrows(
                ApiException.class,
                () -> tools.executeWrite(session, "other", "update_knowledge", args));
        item.put("originReleaseId", "later");
        assertThrows(
                ApiException.class,
                () -> tools.executeWrite(session, "other", "update_knowledge", args));
        verify(incremental, never()).run(any(), any(), any(), any(), any(), eq("other"));
    }
}
