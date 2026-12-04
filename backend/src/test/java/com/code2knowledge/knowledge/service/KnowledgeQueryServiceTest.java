package com.code2knowledge.knowledge.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper;
import java.util.Collections;
import org.junit.jupiter.api.Test;

/** 显式混合检索的失败边界；模型不可用不能伪装成完整混合结果，关键词模式保持独立。 */
class KnowledgeQueryServiceTest {
    /** 无配置、缺索引与模型调用失败均明确失败，避免返回误导结果；关键词查询不调用模型。 */
    @Test
    void hybridRequiresWorkingSemanticPath() {
        KnowledgeMapper mapper = mock(KnowledgeMapper.class);
        KnowledgeSnapshotMapper snapshots = mock(KnowledgeSnapshotMapper.class);
        EmbeddingService embeddings = mock(EmbeddingService.class);
        when(mapper.collection("tenant", "collection"))
                .thenReturn(new KnowledgeCollectionVO("collection", "知识库", "release", 1));
        when(embeddings.modelKey()).thenReturn("model");
        KnowledgeQueryService service = new KnowledgeQueryService(snapshots, embeddings, mapper);
        assertThrows(
                ApiException.class, () -> service.hybrid("tenant", "collection", 1, "库存", "", ""));
        when(embeddings.configured()).thenReturn(true);
        assertThrows(
                ApiException.class, () -> service.hybrid("tenant", "collection", 1, "库存", "", ""));
        when(snapshots.activeIndex("release", "model")).thenReturn("index");
        ApiException unavailable = new ApiException(503, "EMBEDDING_FAILED", "模型连接失败");
        when(embeddings.embed(Collections.singletonList("库存"), true, "model"))
                .thenThrow(unavailable);
        assertSame(
                unavailable,
                assertThrows(
                        ApiException.class,
                        () -> service.hybrid("tenant", "collection", 1, "库存", "", "")));
        clearInvocations(embeddings);
        service.search("tenant", "collection", 1, "库存", "");
        verifyNoInteractions(embeddings);
    }
}
