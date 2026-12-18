package com.code2knowledge.knowledge.service;

import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.knowledge.domain.entity.*;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.mapper.*;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 独立向量索引队列；全量发布独立建索引，增量发布等待索引完成，批次可重放，完整索引成功后原子切换，失败保留原索引。 */
@Service
@Profile("platform")
public class KnowledgeIndexService {
    /** 快照、租约和企业内缓存持久化。 */
    private final KnowledgeSnapshotMapper snapshots;

    /** 当前集合与内容权限持久化。 */
    private final KnowledgeMapper knowledge;

    /** 专用嵌入模型，不读取设备账号。 */
    private final EmbeddingService embeddings;

    /** 与权限变更共享企业锁。 */
    private final AuthorizationMapper authorization;

    /** 模型IO在事务外，完成及指针切换使用短事务。 */
    private final TransactionTemplate transactions;

    /**
     * @param snapshots 独立索引SQL端口
     * @param knowledge 发布和ACL端口
     * @param embeddings 明确部署的嵌入服务
     * @param authorization 企业写锁
     * @param manager Spring事务管理器
     */
    public KnowledgeIndexService(
            KnowledgeSnapshotMapper snapshots,
            KnowledgeMapper knowledge,
            EmbeddingService embeddings,
            AuthorizationMapper authorization,
            PlatformTransactionManager manager) {
        this.snapshots = snapshots;
        this.knowledge = knowledge;
        this.embeddings = embeddings;
        this.authorization = authorization;
        this.transactions = new TransactionTemplate(manager);
    }

    /**
     * @param tenant 当前可信企业
     * @param actor 发起成员，完成前重新验证
     * @param release 已完成知识快照；调用者在权限写事务内使用
     */
    public void enqueue(String tenant, String actor, String release) {
        KnowledgeIndexDO row = new KnowledgeIndexDO();
        row.setId(UUID.randomUUID().toString());
        row.setTenantId(tenant);
        row.setActorId(actor);
        row.setReleaseId(release);
        row.setModelKey(embeddings.modelKey());
        snapshots.queueIndex(row);
    }

    /**
     * @param tenant 已授权企业
     * @param collection 同企业集合
     * @return 无密钥、端点或租约的最新索引状态；未构建明确返回状态
     */
    public Map<String, Object> status(String tenant, String collection) {
        KnowledgeCollectionVO current = knowledge.collection(tenant, collection);
        KnowledgeIndexDO row =
                current == null || current.getActiveReleaseId().isEmpty()
                        ? null
                        : snapshots.indexStatus(current.getActiveReleaseId());
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("state", row == null ? "NOT_BUILT" : row.getState());
        result.put("message", row == null ? "尚未构建向量索引" : row.getMessage());
        result.put("configured", embeddings.configured());
        result.put(
                "ready",
                current != null
                        && embeddings.configured()
                        && snapshots.activeIndex(
                                        current.getActiveReleaseId(), embeddings.modelKey())
                                != null);
        result.put("processedEntries", row == null ? 0 : row.getProcessedEntries());
        result.put("totalEntries", row == null ? 0 : row.getTotalEntries());
        result.put("fragmentCount", row == null ? 0 : row.getFragmentCount());
        result.put(
                "updatedAt",
                row == null || row.getUpdatedAt() == null ? "" : row.getUpdatedAt().toString());
        return result;
    }

    /** 每2秒领取一个索引；网络不持数据库事务，失败只影响索引，不改变知识发布状态。 */
    @Scheduled(scheduler = "knowledgeIndexScheduler", fixedDelay = 2000, initialDelay = 3000)
    public void poll() {
        KnowledgeIndexDO row =
                transactions.execute(
                        status -> {
                            KnowledgeIndexDO next = snapshots.nextIndex();
                            if (next == null) return null;
                            next.setLeaseId(UUID.randomUUID().toString());
                            snapshots.claimIndex(next.getId(), next.getLeaseId());
                            return next;
                        });
        if (row == null) return;
        try {
            if (!embeddings.configured() || !embeddings.modelKey().equals(row.getModelKey()))
                throw new ApiException(409, "INDEX_CONFIG_CHANGED", "嵌入配置已变化，请重新构建");
            List<KnowledgeEntryDO> entries = snapshots.allEntries(row.getReleaseId());
            row.setProcessedEntries(0);
            row.setFragmentCount(0);
            row.setTotalEntries(entries.size());
            transactions.executeWithoutResult(
                    status -> {
                        if (!Integer.valueOf(1)
                                .equals(snapshots.lockIndex(row.getId(), row.getLeaseId())))
                            throw new ApiException(409, "INDEX_LEASE_LOST", "索引租约失效");
                        check(row);
                        // 仅清当前未激活索引的旧片段；缓存可重放，完整旧索引不变。
                        snapshots.clearIndexValues(row.getId());
                        snapshots.indexProgress(row);
                    });
            for (KnowledgeEntryDO entry : entries) {
                renew(row);
                String text = entry.getSearchText();
                if (entry.getBody() != null) {
                    // 历史快照重新做安全业务投影，禁止将旧维护字段或证据发送给模型。
                    com.fasterxml.jackson.databind.JsonNode body =
                            new com.fasterxml.jackson.databind.ObjectMapper()
                                    .readTree(entry.getBody());
                    text = KnowledgeTextService.project(body.path("item"));
                }
                List<String> chunks = KnowledgeChunkService.split(entry.getTitle(), text);
                for (int start = 0; start < chunks.size(); start += 16) {
                    List<String> batch =
                            new ArrayList<>(
                                    chunks.subList(start, Math.min(start + 16, chunks.size())));
                    List<String> vectors = new ArrayList<>();
                    List<String> missing = new ArrayList<>();
                    List<Integer> positions = new ArrayList<>();
                    for (int n = 0; n < batch.size(); n++) {
                        String vector =
                                snapshots.cached(
                                        row.getTenantId(),
                                        row.getModelKey(),
                                        KnowledgeTextService.hash("paragraph-v1\n" + batch.get(n)));
                        vectors.add(vector);
                        if (vector == null) {
                            missing.add(batch.get(n));
                            positions.add(n);
                        }
                    }
                    if (!missing.isEmpty()) {
                        renew(row);
                        List<String> encoded;
                        try {
                            encoded = embeddings.embed(missing, false, row.getModelKey());
                        } catch (ApiException failure) {
                            if (!"EMBEDDING_CONTEXT_LIMIT".equals(failure.getCode())) throw failure;
                            // 批量413不能说明每条都超长；逐个验证，仅拆分真正超限的正文。
                            for (int n = batch.size() - 1; n >= 0; n--) {
                                if (vectors.get(n) != null) continue;
                                List<String> replacements = new ArrayList<>();
                                encodeFragment(batch.get(n), entry.getTitle(), row, replacements);
                                chunks.remove(start + n);
                                chunks.addAll(start + n, replacements);
                            }
                            start -= 16;
                            continue;
                        }
                        renew(row);
                        for (int n = 0; n < missing.size(); n++) {
                            String vector = encoded.get(n);
                            snapshots.cache(
                                    row.getTenantId(),
                                    row.getModelKey(),
                                    KnowledgeTextService.hash("paragraph-v1\n" + missing.get(n)),
                                    vector);
                            vectors.set(positions.get(n), vector);
                        }
                    }
                    final int first = start;
                    renew(row);
                    transactions.executeWithoutResult(
                            status -> {
                                if (!Integer.valueOf(1)
                                        .equals(snapshots.lockIndex(row.getId(), row.getLeaseId())))
                                    throw new ApiException(409, "INDEX_LEASE_LOST", "索引租约失效");
                                check(row);
                                for (int n = 0; n < vectors.size(); n++)
                                    snapshots.indexValue(
                                            row.getId(),
                                            entry.getEntryKey(),
                                            first + n,
                                            vectors.get(n));
                                row.setFragmentCount(row.getFragmentCount() + batch.size());
                                snapshots.indexProgress(row);
                            });
                }
                transactions.executeWithoutResult(
                        status -> {
                            if (!Integer.valueOf(1)
                                    .equals(snapshots.lockIndex(row.getId(), row.getLeaseId())))
                                throw new ApiException(409, "INDEX_LEASE_LOST", "索引租约失效");
                            check(row);
                            row.setProcessedEntries(row.getProcessedEntries() + 1);
                            snapshots.indexProgress(row);
                        });
            }
            transactions.executeWithoutResult(
                    status -> {
                        authorization.lockTenant(row.getTenantId());
                        check(row);
                        row.setState("READY");
                        row.setMessage("完整向量索引已就绪");
                        if (snapshots.finishIndex(row) != 1)
                            throw new ApiException(409, "INDEX_LEASE_LOST", "索引租约失效");
                        snapshots.activateIndex(row.getReleaseId(), row.getId());
                        var release = knowledge.release(row.getTenantId(), row.getReleaseId());
                        if (release != null
                                && "BUILDING".equals(release.getState())
                                && (knowledge.eligible(
                                                        row.getTenantId(),
                                                        row.getActorId(),
                                                        row.getReleaseId())
                                                != 1
                                        || knowledge.finish(
                                                        release.getId(),
                                                        release.getLeaseId(),
                                                        "READY",
                                                        "增量知识和向量索引已就绪")
                                                != 1
                                        || knowledge.activate(
                                                        row.getTenantId(),
                                                        release.getCollectionId(),
                                                        release.getId(),
                                                        release.getExpectedRevision())
                                                != 1))
                            throw new ApiException(409, "BASE_CHANGED", "发布版本或当前授权已变化");
                    });
        } catch (Exception failure) {
            row.setState("FAILED");
            row.setMessage(
                    failure instanceof ApiException
                            ? ((ApiException) failure).getMessage()
                            : "向量构建失败，请检查部署配置与模型服务；知识检索仍可使用");
            transactions.executeWithoutResult(
                    status -> {
                        authorization.lockTenant(row.getTenantId());
                        if (snapshots.finishIndex(row) != 1) return;
                        var release = knowledge.release(row.getTenantId(), row.getReleaseId());
                        if (release != null
                                && "BUILDING".equals(release.getState())
                                && knowledge.finish(
                                                release.getId(),
                                                release.getLeaseId(),
                                                "FAILED",
                                                "增量索引失败，旧发布仍可用，请重试发布")
                                        == 1) {
                            knowledge.discardEntries(release.getId());
                            knowledge.discardMembers(release.getId());
                        }
                    });
        }
    }

    /**
     * @param text 当前完整片段，含可选父标题
     * @param title 父业务条目标题，可为null；拆分后继续携带上下文
     * @param row 未过期索引租约，网络前后重新校验
     * @param accepted 接收已校验且已写缓存的文本片段，保持正文顺序
     * @throws ApiException 单个码点仍无法编码、租约失效或其他模型错误时失败，不截断正文
     */
    private void encodeFragment(
            String text, String title, KnowledgeIndexDO row, List<String> accepted) {
        String hash = KnowledgeTextService.hash("paragraph-v1\n" + text);
        if (snapshots.cached(row.getTenantId(), row.getModelKey(), hash) != null) {
            accepted.add(text);
            return;
        }
        renew(row);
        try {
            String vector =
                    embeddings
                            .embed(Collections.singletonList(text), false, row.getModelKey())
                            .get(0);
            renew(row);
            snapshots.cache(row.getTenantId(), row.getModelKey(), hash, vector);
            accepted.add(text);
        } catch (ApiException failure) {
            if (!"EMBEDDING_CONTEXT_LIMIT".equals(failure.getCode())) throw failure;
            String prefix = title == null ? "" : title.trim();
            if (prefix.codePointCount(0, prefix.length()) > 200)
                prefix = prefix.substring(0, prefix.offsetByCodePoints(0, 200));
            if (!prefix.isEmpty()) prefix += "\n";
            String body =
                    !prefix.isEmpty() && text.startsWith(prefix)
                            ? text.substring(prefix.length())
                            : text;
            int points = body.codePointCount(0, body.length());
            if (points < 2) throw failure;
            int middle = body.offsetByCodePoints(0, points / 2);
            encodeFragment(prefix + body.substring(0, middle), title, row, accepted);
            encodeFragment(prefix + body.substring(middle), title, row, accepted);
        }
    }

    /**
     * @param row 当前租约任务
     * @throws ApiException 失权或过期时停止，不恢复旧租约
     */
    private void renew(KnowledgeIndexDO row) {
        transactions.executeWithoutResult(
                status -> {
                    check(row);
                    if (snapshots.renewIndex(row.getId(), row.getLeaseId()) != 1)
                        throw new ApiException(409, "INDEX_LEASE_LOST", "索引租约失效");
                });
    }

    /**
     * @param row 内部索引任务，不接受浏览器租约
     * @throws ApiException 发布动作或知识阅读范围失效时拒绝处理
     */
    private void check(KnowledgeIndexDO row) {
        com.code2knowledge.knowledge.domain.entity.KnowledgeReleaseDO release =
                knowledge.release(row.getTenantId(), row.getReleaseId());
        if (!embeddings.modelKey().equals(row.getModelKey()))
            throw new ApiException(409, "INDEX_CONFIG_CHANGED", "嵌入配置已变化，请重新构建");
        if (release == null
                || snapshots.indexEligible(row) != 1
                || knowledge.allowed(
                                row.getTenantId(),
                                row.getActorId(),
                                release.getCollectionId(),
                                "KNOWLEDGE")
                        != 1)
            throw new ApiException(403, "INDEX_ACCESS_CHANGED", "索引构建权限已变化，请确认发布与知识阅读权限");
    }
}
