package com.code2knowledge.knowledge.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.knowledge.domain.entity.KnowledgeEntryDO;
import com.code2knowledge.knowledge.domain.entity.KnowledgeIndexDO;
import com.code2knowledge.knowledge.domain.entity.KnowledgeReleaseDO;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.PlatformTransactionManager;

/** 独立索引分块验收；合成向量只证明长业务文本完整处理及租约门禁，不证明模型语义质量。 */
class KnowledgeIndexServiceTest {
    /** 长单元按码点分批，不截断；完整向量写入前必须锁当前租约，完成后才切换指针。 */
    @Test
    void longBusinessUnitIsFullyEmbeddedBeforeActivation() {
        runIndex(false);
    }

    /** 模型返回上下文不足时继续拆分，完整中文与Unicode正文仍被编码，不截断也不限制任务长度。 */
    @Test
    void contextOverflowSplitsWithoutLosingContent() {
        runIndex(true);
    }

    /**
     * @param shortContext true模拟仅接受300码点的模型，false使用正常片段长度
     */
    private void runIndex(boolean shortContext) {
        KnowledgeSnapshotMapper snapshots = mock(KnowledgeSnapshotMapper.class);
        KnowledgeMapper knowledge = mock(KnowledgeMapper.class);
        EmbeddingService embeddings = mock(EmbeddingService.class);
        KnowledgeIndexDO job = new KnowledgeIndexDO();
        job.setId("index");
        job.setReleaseId("release");
        job.setTenantId("tenant");
        job.setActorId("actor");
        job.setModelKey("model");
        KnowledgeReleaseDO release = new KnowledgeReleaseDO();
        release.setCollectionId("collection");
        KnowledgeEntryDO entry = new KnowledgeEntryDO();
        entry.setEntryKey("entry");
        StringBuilder text = new StringBuilder();
        for (int n = 0; n < 20000; n++) text.append("退款😀");
        text.append("X");
        entry.setSearchText(text.toString());
        when(snapshots.nextIndex()).thenReturn(job);
        when(snapshots.allEntries("release")).thenReturn(Collections.singletonList(entry));
        when(snapshots.indexEligible(job)).thenReturn(1);
        when(snapshots.renewIndex(eq("index"), anyString())).thenReturn(1);
        when(snapshots.lockIndex(eq("index"), anyString())).thenReturn(1);
        when(snapshots.finishIndex(job)).thenReturn(1);
        when(knowledge.release("tenant", "release")).thenReturn(release);
        when(knowledge.allowed("tenant", "actor", "collection", "KNOWLEDGE")).thenReturn(1);
        when(embeddings.configured()).thenReturn(true);
        when(embeddings.modelKey()).thenReturn("model");
        Map<String, String> cache = new HashMap<>();
        when(snapshots.cached(eq("tenant"), eq("model"), anyString()))
                .thenAnswer(invocation -> cache.get(invocation.getArgument(2)));
        doAnswer(
                        invocation -> {
                            cache.put(invocation.getArgument(2), invocation.getArgument(3));
                            return null;
                        })
                .when(snapshots)
                .cache(eq("tenant"), eq("model"), anyString(), anyString());
        AtomicInteger count = new AtomicInteger();
        when(embeddings.embed(anyList(), eq(false), eq("model")))
                .thenAnswer(
                        invocation -> {
                            // 每个输入批次有界，但完整正文累计处理，不以单次模型请求限制整条业务知识。
                            List<String> values = invocation.getArgument(0);
                            assertTrue(values.size() <= 16);
                            if (shortContext
                                    && values.stream()
                                            .anyMatch(
                                                    value ->
                                                            value.codePointCount(0, value.length())
                                                                    > 300))
                                throw new com.code2knowledge.common.exception.ApiException(
                                        503, "EMBEDDING_CONTEXT_LIMIT", "合成模型上下文不足");
                            List<String> result = new ArrayList<>();
                            for (String value : values) {
                                int points = value.codePointCount(0, value.length());
                                assertTrue(points <= 1600);
                                count.addAndGet(points);
                                result.add("[1,2]");
                            }
                            return result;
                        });
        KnowledgeIndexService service =
                new KnowledgeIndexService(
                        snapshots,
                        knowledge,
                        embeddings,
                        mock(AuthorizationMapper.class),
                        mock(PlatformTransactionManager.class));
        service.poll();
        // 重复正文片段复用缓存；最后一个单码点仍被处理，超长输入不导致整批失败。
        assertTrue(count.get() > 0);
        assertTrue(count.get() <= 60001);
        org.mockito.InOrder order = inOrder(snapshots);
        order.verify(snapshots).lockIndex(eq("index"), anyString());
        order.verify(snapshots).indexValue("index", "entry", 0, "[1,2]");
        verify(snapshots, times(shortContext ? 201 : 51))
                .indexValue(eq("index"), eq("entry"), anyInt(), eq("[1,2]"));
        assertEquals(1, job.getProcessedEntries());
        assertEquals(shortContext ? 201 : 51, job.getFragmentCount());
        order.verify(snapshots).finishIndex(job);
        order.verify(snapshots).activateIndex("release", "index");
    }
}
