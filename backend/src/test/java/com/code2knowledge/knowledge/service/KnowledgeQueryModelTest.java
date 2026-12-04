package com.code2knowledge.knowledge.service;

import static org.mockito.Mockito.*;

import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper;
import java.util.Collections;
import org.junit.jupiter.api.Test;

/** 查询模型身份回归；模拟管理员在查询嵌入期间切换模型，排名始终使用生成查询向量的原身份。 */
class KnowledgeQueryModelTest {
    /** Web混合查询、全库和MCP范围查询必须将相同模型键传给嵌入和SQL，不在网络调用后重新取模型。 */
    @Test
    void hybridGlobalAndScopedRankingKeepQueryModelIdentity() {
        for (String mode : new String[] {"hybrid", "global", "scoped"}) {
            KnowledgeSnapshotMapper snapshots = mock(KnowledgeSnapshotMapper.class);
            KnowledgeMapper mapper = mock(KnowledgeMapper.class);
            EmbeddingService embeddings = mock(EmbeddingService.class);
            KnowledgeCollectionVO collection =
                    new KnowledgeCollectionVO("collection", "合成集合", "release", 1);
            when(mapper.collection("tenant", "collection")).thenReturn(collection);
            when(snapshots.activeIndex("release", "first")).thenReturn("index");
            when(embeddings.modelKey()).thenReturn("first", "second");
            when(embeddings.configured()).thenReturn(true);
            when(embeddings.embed(Collections.singletonList("任务"), true, "first"))
                    .thenReturn(Collections.singletonList("[1,2]"));
            KnowledgeQueryService service =
                    new KnowledgeQueryService(snapshots, embeddings, mapper);
            if ("hybrid".equals(mode)) {
                service.hybrid("tenant", "collection", 1, "任务", "", "");
                verify(snapshots)
                        .fused(
                                "tenant",
                                "release",
                                "",
                                Collections.emptyList(),
                                "任务",
                                "",
                                "",
                                "first",
                                "[1,2]",
                                0);
            } else if ("global".equals(mode)) {
                service.global("tenant", "actor", 1, "任务", "");
                verify(snapshots)
                        .fused(
                                "tenant",
                                "",
                                "actor",
                                Collections.emptyList(),
                                "任务",
                                "",
                                "",
                                "first",
                                "[1,2]",
                                0);
            } else {
                service.scoped("tenant", Collections.singletonList("collection"), 1, "任务", "");
                verify(snapshots)
                        .fused(
                                "tenant",
                                "",
                                "",
                                Collections.singletonList("collection"),
                                "任务",
                                "",
                                "",
                                "first",
                                "[1,2]",
                                0);
            }
            verify(embeddings).embed(Collections.singletonList("任务"), true, "first");
            verify(embeddings, times(1)).modelKey();
        }
    }
}
