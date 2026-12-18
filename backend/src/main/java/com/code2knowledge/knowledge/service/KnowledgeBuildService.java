package com.code2knowledge.knowledge.service;

import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.knowledge.domain.entity.KnowledgeEntryDO;
import com.code2knowledge.knowledge.domain.entity.KnowledgeReleaseDO;
import com.code2knowledge.knowledge.domain.vo.KnowledgeCollectionVO;
import com.code2knowledge.knowledge.exception.KnowledgeBuildException;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** 持久化发布后台构建；单调度线程、有界原包、数据库租约跨实例互斥，IO在事务外，索引/状态/指针同事务生效。 */
@Service
@Profile("platform")
public class KnowledgeBuildService {
    /** 发布提交前重查系统归属。 */
    private final SystemKnowledgeService systemKnowledge;

    /** 发布与条目SQL端口。 */
    private final KnowledgeMapper mapper;

    /** 类型化知识包投影，不调用模型。 */
    private final KnowledgePackageService packages;

    /** 部署专用嵌入，仅处理公开投影，未启用不生成向量。 */
    private final EmbeddingService embeddings;

    /** 快照继承及包引用，与发布原子生效。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper snapshots;

    /** 向量任务独立排队，模型故障不影响知识可用性。 */
    private final KnowledgeIndexService indexes;

    /** 显式短事务，将慢对象IO与数据库锁分开。 */
    private final TransactionTemplate transactions;

    /** 与授权和发布写入使用相同企业互斥锁。 */
    private final AuthorizationMapper authorization;

    /**
     * @param mapper 发布SQL端口
     * @param packages 包投影器
     * @param manager Spring事务管理器
     * @param authorization 企业互斥端口
     * @param embeddings 显式部署嵌入适配，构造不执行IO
     * @param snapshots 快照持久化
     * @param systemKnowledge 系统归属校验
     * @param indexes 独立索引队列
     */
    public KnowledgeBuildService(
            KnowledgeMapper mapper,
            KnowledgePackageService packages,
            PlatformTransactionManager manager,
            AuthorizationMapper authorization,
            EmbeddingService embeddings,
            com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper snapshots,
            KnowledgeIndexService indexes,
            SystemKnowledgeService systemKnowledge) {
        this.systemKnowledge = systemKnowledge;
        this.mapper = mapper;
        this.packages = packages;
        this.transactions = new TransactionTemplate(manager);
        this.authorization = authorization;
        this.embeddings = embeddings;
        this.snapshots = snapshots;
        this.indexes = indexes;
    }

    /** 每2秒最多领取一个构建，重启从队列或过期租约恢复；异常仅记录受控错误类别和安全资产位置，不输出正文、底层异常或密钥。 */
    @Scheduled(scheduler = "knowledgeBuildScheduler", fixedDelay = 2000, initialDelay = 2000)
    public void poll() {
        KnowledgeReleaseDO row =
                transactions.execute(
                        status -> {
                            KnowledgeReleaseDO next = mapper.next();
                            if (next == null) return null;
                            next.setLeaseId(UUID.randomUUID().toString());
                            mapper.claim(next.getId(), next.getLeaseId());
                            return next;
                        });
        if (row == null) return;
        try {
            CandidateDO candidate = mapper.candidate(row.getId());
            if (candidate == null || !candidate.getDigest().equals(row.getDigest()))
                throw new KnowledgeBuildException("CANDIDATE_CHANGED", "", "候选不可用或摘要不匹配，请重新检查审核对象");
            List<KnowledgeEntryDO> entries = packages.build(candidate, row.getId());
            transactions.executeWithoutResult(status -> complete(row, entries));
        } catch (Exception failure) {
            transactions.executeWithoutResult(
                    status ->
                            mapper.finish(
                                    row.getId(),
                                    row.getLeaseId(),
                                    "FAILED",
                                    failure instanceof KnowledgeBuildException
                                            ? failure.getMessage()
                                            : "[BUILD_FAILED] 构建失败，请检查服务可用性或联系管理员；记录："
                                                    + row.getId()));
        }
    }

    /**
     * @param row 当前持有租约版本
     * @param entries 完整构建条目
     * @throws IllegalStateException 租约/授权/集合版本变化则整事务回滚；旧激活内容不受影响
     */
    private void complete(KnowledgeReleaseDO row, List<KnowledgeEntryDO> entries) {
        authorization.lockTenant(row.getTenantId());
        if (mapper.leased(row.getId(), row.getLeaseId()) != 1
                || mapper.eligible(row.getTenantId(), row.getActorId(), row.getId()) != 1)
            throw new KnowledgeBuildException("BUILD_ACCESS_CHANGED", "", "构建租约或当前发布授权失效，请确认权限后重试");
        KnowledgeCollectionVO collection =
                mapper.collection(row.getTenantId(), row.getCollectionId());
        if (collection == null || collection.getRevision() != row.getExpectedRevision())
            throw new KnowledgeBuildException("COLLECTION_CHANGED", "", "集合版本已变化，请刷新后重新发布");
        systemKnowledge.validatePublication(row.getTenantId(), row.getCandidateId(), collection);
        snapshots.inheritEntries(row.getId(), row.getBaseReleaseId(), row.getPackageId());
        snapshots.inheritMembers(row.getId(), row.getBaseReleaseId(), row.getPackageId());
        snapshots.ownMember(row.getId(), row.getPackageId());
        for (KnowledgeEntryDO entry : entries) {
            entry.setPackageId(row.getPackageId());
            entry.setOriginReleaseId(row.getId());
            entry.setEntryKey(
                    row.getPackageId()
                            + ":"
                            + (entry.getEntryKey().length() <= 463
                                    ? entry.getEntryKey()
                                    : KnowledgeTextService.hash(entry.getEntryKey())));
            mapper.entry(entry);
        }
        if (embeddings.configured() && mapper.incremental(row.getId()) == 1) {
            if (mapper.stageIndex(row.getId(), row.getLeaseId()) != 1)
                throw new KnowledgeBuildException("INDEX_CONFLICT", "", "增量索引租约失效");
            indexes.enqueue(row.getTenantId(), row.getActorId(), row.getId());
            return;
        }
        if (mapper.finish(row.getId(), row.getLeaseId(), "READY", "知识、关系及映射构建完成") != 1
                || mapper.activate(
                                row.getTenantId(),
                                row.getCollectionId(),
                                row.getId(),
                                row.getExpectedRevision())
                        != 1)
            throw new KnowledgeBuildException("ACTIVATION_CONFLICT", "", "发布状态已变化，本次写入已回滚，请刷新后重试");
        if (embeddings.configured())
            indexes.enqueue(row.getTenantId(), row.getActorId(), row.getId());
    }
}
