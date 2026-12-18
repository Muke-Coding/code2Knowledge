package com.code2knowledge.knowledge.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.service.CandidateAccessService;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.common.service.SearchKeywords;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.domain.dto.*;
import com.code2knowledge.knowledge.domain.entity.*;
import com.code2knowledge.knowledge.domain.vo.*;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.code2knowledge.review.domain.vo.ReviewVO;
import com.code2knowledge.review.service.ReviewService;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 发布治理和统一业务查询；写入企业锁短事务，所有阅读每次重查独立知识ACL，正文不加载证据，不依赖源码分析授权。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class KnowledgeService {
    /** 以可信任务关联固定增量版本。 */
    private final com.code2knowledge.incremental.mapper.IncrementalMapper updates;

    /** 系统归属必须在发布写事务校验。 */
    private final SystemKnowledgeService systemKnowledge;

    /** Web与MCP共享的固定版本业务查询。 */
    private final KnowledgeQueryService queries;

    /** 多包快照持久化，不按名称推测身份。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper snapshots;

    /** 独立索引队列。 */
    private final KnowledgeIndexService indexes;

    /** 专用嵌入能力状态，不暴露配置细节。 */
    private final EmbeddingService embeddings;

    /** 发布文件知识投影；不开放原包和证据字段。 */
    private final KnowledgePackageService packageReader;

    /** 不可变文件清单解析器，不接收调用者提供的对象位置。 */
    private final com.fasterxml.jackson.databind.ObjectMapper json;

    /** 当前启用会话与动作，写事务持企业锁。 */
    private final IdentityService identity;

    /** 版本、ACL及知识投影持久化。 */
    private final KnowledgeMapper mapper;

    /** 发布申请时仍须当前可读取候选。 */
    private final CandidateAccessService candidates;

    /** 已确认审核授权读取，不能绕过指定审核决定。 */
    private final ReviewService reviews;

    /** 发布固定审核副本；原始候选保留审计，不从读取路径生成副本。 */
    private final com.code2knowledge.review.mapper.ReviewArtifactMapper reviewArtifacts;

    /** 与治理写操作同事务审计，只记录资源UUID。 */
    private final IdentityMapper audit;

    /**
     * @param review 已确认审核UUID @param system 历史归属明确选择；null为只读 @return 固定系统知识库，不允许选择其他发布目标 @throws
     *     ApiException 当前候选无权404或归属冲突409
     */
    @Transactional
    public KnowledgeCollectionVO target(String review, String system) {
        AccountDO actor = identity.require("knowledge.publish");
        ReviewVO value = reviews.get(review);
        candidates.readable(value.getCandidateId());
        if (system != null) return systemKnowledge.assignLegacy(value.getCandidateId(), system);
        return systemKnowledge.target(actor.getTenantId(), value.getCandidateId());
    }

    /**
     * @return 当前部署检索能力，不做模型连通性宣称
     * @throws ApiException 无知识动作403
     */
    public java.util.Map<String, Object> retrievalStatus() {
        identity.require("knowledge.read");
        return embeddings.status();
    }

    /**
     * @return 按当前知识阅读授权可见的系统选项，不要求目录权限
     */
    @Transactional(readOnly = true)
    public List<KnowledgeSystemVO> systems() {
        AccountDO actor = identity.require("knowledge.read");
        return mapper.systems(actor.getTenantId(), actor.getId(), "KNOWLEDGE");
    }

    /**
     * @param kind MEMBER、ROLE
     * @param query 主体名称关键词
     * @param page 起始1页码
     * @return 当前企业可授予的20条主体摘要
     * @throws ApiException 无授权动作403、参数400
     */
    @Transactional(readOnly = true)
    public List<KnowledgeSubjectVO> subjects(String kind, String query, int page) {
        AccountDO actor = identity.require("knowledge.grant");
        page(page);
        if (!Arrays.asList("MEMBER", "ROLE").contains(kind))
            throw new ApiException(400, "INVALID_GRANT", "授权主体类型无效");
        return mapper.subjects(actor.getTenantId(), kind, keyword(query), (page - 1) * 20);
    }

    /**
     * @param id 同企业集合UUID
     * @return 当前发布内全部白名单文件，按包和清单排序；无证据正文
     * @throws ApiException 无动作403、无知识授权404、未发布409、损坏清单503
     */
    public List<KnowledgeFileVO> files(String id) {
        AccountDO actor = identity.require("knowledge.read");
        KnowledgeCollectionVO current = readable(actor, id, "KNOWLEDGE");
        String release = published(current, "");
        List<KnowledgeFileVO> result = new ArrayList<>();
        try {
            for (KnowledgePackageDO pack : snapshots.packages(actor.getTenantId(), id)) {
                CandidateDO candidate = snapshots.publishedCandidate(release, pack.getId());
                if (pack.getOriginReleaseId().isEmpty()) continue;
                if (candidate == null) throw new IllegalStateException("发布成员不完整");
                for (com.fasterxml.jackson.databind.JsonNode asset :
                        json.readTree(candidate.getReport()).path("assets")) {
                    String path = asset.path("path").asText();
                    if (packageReader.readableFile(path))
                        result.add(
                                new KnowledgeFileVO(release, pack.getId(), pack.getName(), path));
                }
            }
        } catch (Exception failure) {
            throw new ApiException(503, "ARTIFACT_UNAVAILABLE", "发布目录暂不可读取");
        }
        published(readable(identity.require("knowledge.read"), id, "KNOWLEDGE"), release);
        return result;
    }

    /**
     * @param id 当前集合UUID
     * @param pack 当前快照内稳定包UUID
     * @param path 知识清单精确相对路径
     * @param expected 必填完整快照UUID，防止更新时混用文件
     * @return 知识投影，始终剥离证据；无数据库长事务，IO后重查会话与ACL
     * @throws ApiException 无权404、版本变化409、对象读取或投影失败503
     */
    public KnowledgeFileContentVO file(String id, String pack, String path, String expected) {
        AccountDO actor = identity.require("knowledge.read");
        String release = published(readable(actor, id, "KNOWLEDGE"), expected);
        if (expected == null || expected.isEmpty())
            throw new ApiException(400, "RELEASE_REQUIRED", "请提供目录版本");
        CandidateDO candidate = snapshots.publishedCandidate(release, pack);
        if (candidate == null || !packageReader.readableFile(path))
            throw new ApiException(404, "NOT_FOUND", "知识文件不存在");
        String content;
        try {
            content = packageReader.publishedFile(candidate, path);
        } catch (ApiException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new ApiException(503, "ARTIFACT_UNAVAILABLE", "知识文件暂不可读取或无法安全投影");
        }
        published(readable(identity.require("knowledge.read"), id, "KNOWLEDGE"), release);
        return new KnowledgeFileContentVO(release, pack, path, content);
    }

    /**
     * @param id 当前集合UUID，不为空
     * @param expected 必填发布快照UUID，不允许导出过程中混入其他版本
     * @return 当前知识阅读投影的临时ZIP资源；以稳定包UUID分目录，流关闭时删除，不包含原料或独立证据
     * @throws ApiException 无动作403、无集合范围404、未发布或版本变化409、对象损坏503；无写事务，结束前重查会话和ACL
     */
    public org.springframework.core.io.InputStreamResource export(String id, String expected) {
        AccountDO actor = identity.require("knowledge.read");
        if (expected == null || expected.isEmpty())
            throw new ApiException(400, "RELEASE_REQUIRED", "请提供发布版本");
        String release = published(readable(actor, id, "KNOWLEDGE"), expected);
        List<KnowledgePackageDO> packs =
                snapshots.snapshotPackages(actor.getTenantId(), id, release);
        java.nio.file.Path archive = null;
        boolean handedOff = false;
        try {
            // 集合可以包含大量包，ZIP在临时文件中构建，不把整份知识库复制到Java堆；默认临时文件权限不扩大。
            archive = java.nio.file.Files.createTempFile("c2k-knowledge-", ".zip");
            try (java.util.zip.ZipOutputStream zip =
                    new java.util.zip.ZipOutputStream(
                            java.nio.file.Files.newOutputStream(archive))) {
                for (KnowledgePackageDO pack : packs) {
                    published(
                            readable(identity.require("knowledge.read"), id, "KNOWLEDGE"), release);
                    CandidateDO candidate = snapshots.publishedCandidate(release, pack.getId());
                    if (candidate == null) throw new IllegalArgumentException("发布成员不完整");
                    for (java.util.Map.Entry<String, String> asset :
                            packageReader.publishedFiles(candidate).entrySet()) {
                        String path = asset.getKey();
                        // 名称可能重名或含路径符，以稳定包UUID隔离；拒绝特殊路径，避免解压越界。
                        if (!pack.getId().matches("[a-zA-Z0-9-]+")
                                || path.startsWith("/")
                                || path.contains("\\")
                                || path.contains(":")
                                || path.chars().anyMatch(c -> c < 32 || c == 127)
                                || java.util.Arrays.stream(path.split("/", -1))
                                        .anyMatch(
                                                part ->
                                                        part.isEmpty()
                                                                || part.equals(".")
                                                                || part.equals("..")))
                            throw new IllegalArgumentException("发布文件路径无效");
                        String content = asset.getValue();
                        zip.putNextEntry(new java.util.zip.ZipEntry(pack.getId() + "/" + path));
                        zip.write(content.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                        zip.closeEntry();
                    }
                }
            }
            published(readable(identity.require("knowledge.read"), id, "KNOWLEDGE"), release);
            final java.nio.file.Path completed = archive;
            java.io.InputStream input =
                    new java.io.FilterInputStream(java.nio.file.Files.newInputStream(completed)) {
                        /**
                         * @throws java.io.IOException 关闭下载流或删除临时ZIP失败；包括浏览器中断连接的清理路径
                         */
                        @Override
                        public void close() throws java.io.IOException {
                            try {
                                super.close();
                            } finally {
                                java.nio.file.Files.deleteIfExists(completed);
                            }
                        }
                    };
            handedOff = true;
            return new org.springframework.core.io.InputStreamResource(input);
        } catch (ApiException failure) {
            throw failure;
        } catch (Exception failure) {
            throw new ApiException(503, "ARTIFACT_UNAVAILABLE", "发布知识暂不可导出，请稍后重试");
        } finally {
            if (!handedOff && archive != null) {
                try {
                    java.nio.file.Files.deleteIfExists(archive);
                } catch (java.io.IOException cleanupFailure) {
                    archive.toFile().deleteOnExit();
                }
            }
        }
    }

    /**
     * @param current 已授权集合公开元数据
     * @param expected 可选客户端完整快照，空串取当前
     * @return 非空当前发布UUID
     * @throws ApiException 未发布或版本变化409，不读取旧版本
     */
    private String published(KnowledgeCollectionVO current, String expected) {
        if (current.getActiveReleaseId().isEmpty())
            throw new ApiException(409, "NOT_PUBLISHED", "该集合尚未发布");
        if (expected != null
                && !expected.isEmpty()
                && !expected.equals(current.getActiveReleaseId()))
            throw new ApiException(409, "KNOWLEDGE_CHANGED", "知识版本已变化，请刷新目录");
        return current.getActiveReleaseId();
    }

    /**
     * @param id 当前集合UUID
     * @param page 起始1页码
     * @return 当前20条独立授权，仅管理动作可读取
     * @throws ApiException 无动作403、集合404、页码400
     */
    @Transactional(readOnly = true)
    public List<KnowledgeGrantVO> grants(String id, int page) {
        AccountDO actor = identity.require("knowledge.grant");
        collection(actor, id);
        page(page);
        return mapper.grants(actor.getTenantId(), id, (page - 1) * 20);
    }

    /**
     * @param id 集合UUID
     * @return 当前可见元数据
     * @throws ApiException 无知识动作403、无管理或阅读资格404
     */
    @Transactional(readOnly = true)
    public KnowledgeCollectionVO get(String id) {
        AccountDO actor = identity.require("knowledge.read");
        metadata(actor, id);
        return collection(actor, id);
    }

    /**
     * @param page 起始1页码
     * @param systemId 可选所属系统
     * @param keyword 可选集合名称
     * @return 授权集合分页，管理动作只扩大元数据范围
     * @throws ApiException 无动作403或非法页码400
     */
    @Transactional(readOnly = true)
    public KnowledgePageVO list(int page, String keyword, String systemId) {
        AccountDO actor = identity.require("knowledge.read");
        page(page);
        keyword = keyword(keyword);
        List<String> permissions = identity.permissions(actor);
        boolean manage =
                permissions.contains("knowledge.publish")
                        || permissions.contains("knowledge.grant");
        return new KnowledgePageVO(
                mapper.list(
                        actor.getTenantId(),
                        actor.getId(),
                        manage,
                        keyword,
                        (page - 1) * 20,
                        "KNOWLEDGE",
                        systemId),
                page,
                mapper.count(
                        actor.getTenantId(),
                        actor.getId(),
                        manage,
                        keyword,
                        "KNOWLEDGE",
                        systemId));
    }

    /**
     * @param name 旧客户端传入名称，不再用于创建
     * @return 此入口不返回数据，知识库由系统自动建立
     * @throws ApiException 无发布动作403；其他情况固定409且无写副作用
     */
    @Transactional
    public KnowledgeCollectionVO create(String name) {
        identity.require("knowledge.publish");
        throw new ApiException(409, "SYSTEM_KNOWLEDGE_MANAGED", "知识库由系统管理自动建立，无需新建知识集合");
    }

    /**
     * @param id 同企业集合
     * @param input 精确成员/角色与独立能力
     * @throws ApiException 无授权动作403、主体404、版本409；撤销下一请求生效
     */
    @Transactional
    public void grant(String id, KnowledgeGrantDTO input) {
        AccountDO actor = identity.require("knowledge.grant");
        collection(actor, id);
        if (input == null
                || input.getRevision() == null
                || !Arrays.asList("MEMBER", "ROLE").contains(input.getSubjectKind())
                || !Arrays.asList("KNOWLEDGE", "EVIDENCE").contains(input.getCapability())
                || input.isIncludeChildren())
            throw new ApiException(400, "INVALID_GRANT", "请明确授权主体、能力和集合版本");
        if (input.isAllow() && mapper.subject(actor.getTenantId(), input) != 1)
            throw new ApiException(404, "NOT_FOUND", "授权主体不存在或不可用");
        if (mapper.touch(actor.getTenantId(), id, input.getRevision()) != 1) conflict();
        if (input.isAllow()) mapper.grant(actor.getTenantId(), id, input);
        else mapper.revoke(actor.getTenantId(), id, input);
        audit.audit(actor.getTenantId(), actor.getId(), "knowledge.grant.changed", id);
    }

    /**
     * @param id 同企业集合
     * @param input 已确认审核及集合版本
     * @return 幂等排队版本，后台构建成功才激活
     * @throws ApiException 审核不符、工单已完成或正在其他集合发布409、无资格403/404；申请不读取对象IO
     */
    @Transactional
    public KnowledgeReleaseVO publish(String id, KnowledgePublishDTO input) {
        AccountDO actor = identity.require("knowledge.publish");
        KnowledgeCollectionVO collection = collection(actor, id);
        if (input == null || input.getRevision() == null || input.getReviewId() == null)
            throw new ApiException(400, "INVALID_PUBLICATION", "请选择确认的审核和集合版本");
        ReviewVO review = reviews.get(input.getReviewId());
        if (!"CONFIRMED".equals(review.getState()))
            throw new ApiException(409, "REVIEW_REQUIRED", "仅审核确认的候选可以发布");
        CandidateDO candidate = candidates.readable(review.getCandidateId());
        systemKnowledge.validatePublication(actor.getTenantId(), candidate.getId(), collection);
        if (!candidate.getDigest().equals(review.getDigest())) conflict();
        com.code2knowledge.review.domain.entity.ReviewArtifactDO reviewed =
                reviewArtifacts.get(actor.getTenantId(), review.getId());
        if (reviewed == null)
            throw new ApiException(
                    409, "REVIEW_ARTIFACT_REQUIRED", "请由原审核人在待我审核的审核记录中明确确认整包并生成审核版本");
        KnowledgeReleaseDO previous =
                mapper.existing(actor.getTenantId(), id, candidate.getId(), review.getId());
        boolean upgrade = input.getUpgradeReleaseId() != null;
        if (previous != null
                && previous.getReviewArtifactId() != null
                && !"FAILED".equals(previous.getState())) return releaseView(previous);
        KnowledgeReleaseDO legacy = null;
        if (upgrade) {
            legacy = mapper.release(actor.getTenantId(), input.getUpgradeReleaseId());
            if (legacy == null
                    || !id.equals(legacy.getCollectionId())
                    || !"READY".equals(legacy.getState())
                    || legacy.getReviewArtifactId() != null
                    || !candidate.getId().equals(legacy.getCandidateId())
                    || !review.getId().equals(legacy.getReviewId())
                    || snapshots.packages(actor.getTenantId(), id).stream()
                            .noneMatch(
                                    pack ->
                                            input.getUpgradeReleaseId()
                                                    .equals(pack.getOriginReleaseId())))
                throw new ApiException(
                        409, "LEGACY_RELEASE_CHANGED", "只能显式升级当前快照中仍在使用的旧包审核版本，请刷新后重试");
            input.setPackageId(legacy.getPackageId());
        } else if (previous != null
                && previous.getReviewArtifactId() == null
                && "READY".equals(previous.getState()))
            throw new ApiException(409, "LEGACY_UPGRADE_REQUIRED", "请在知识库设置的发布历史中显式升级审核版本");
        if (previous != null && previous.getReviewArtifactId() == null) previous = null;
        // 企业写锁使检查与新发布插入串行；相同发布先走幂等返回，不创建额外版本或重新打开已完成工单。
        String publicationState =
                mapper.workorderPublicationState(actor.getTenantId(), candidate.getId());
        if ("READY".equals(publicationState) && !upgrade)
            throw new ApiException(409, "WORKORDER_COMPLETED", "工单已完成发布，不能重复发布");
        if (Arrays.asList("QUEUED", "BUILDING").contains(publicationState))
            throw new ApiException(409, "WORKORDER_PUBLISHING", "工单正在发布，请等待构建完成");
        for (KnowledgeReleaseDO inflight : mapper.releases(actor.getTenantId(), id))
            if (Arrays.asList("QUEUED", "BUILDING").contains(inflight.getState()))
                throw new ApiException(409, "BUILD_IN_PROGRESS", "本集合已有发布构建，请等待完成");
        var update = candidate.getTaskId() == null ? null : updates.task(candidate.getTaskId());
        if (update != null
                && (!id.equals(update.getCollectionId())
                        || snapshots.packages(actor.getTenantId(), id).stream()
                                .noneMatch(
                                        p ->
                                                p.getId().equals(update.getPackageId())
                                                        && p.getOriginReleaseId()
                                                                .equals(
                                                                        update
                                                                                .getOriginReleaseId()))
                        || (input.getPackageId() != null
                                && !input.getPackageId().isEmpty()
                                && !input.getPackageId().equals(update.getPackageId()))))
            throw new ApiException(409, "BASE_CHANGED", "知识包基准已变化，请重新检查更新");
        if (previous != null) {
            if (collection.getRevision() != input.getRevision()) conflict();
            mapper.requeue(previous.getId(), collection.getRevision(), actor.getId());
            audit.audit(
                    actor.getTenantId(),
                    actor.getId(),
                    "knowledge.publish.retried",
                    previous.getId());
            return releaseView(mapper.release(actor.getTenantId(), previous.getId()));
        }
        if (collection.getRevision() != input.getRevision()) conflict();
        KnowledgeReleaseDO row = new KnowledgeReleaseDO();
        row.setId(UUID.randomUUID().toString());
        row.setTenantId(actor.getTenantId());
        row.setCollectionId(id);
        row.setCandidateId(candidate.getId());
        row.setReviewId(review.getId());
        row.setReviewArtifactId(reviewed.getReviewId());
        row.setDigest(candidate.getDigest());
        row.setExpectedRevision(collection.getRevision());
        row.setActorId(actor.getId());
        String explicit = update == null ? input.getPackageId() : update.getPackageId();
        String lineage =
                candidate.getTaskId() == null
                        ? null
                        : snapshots.lineage(actor.getTenantId(), candidate.getTaskId());
        KnowledgePackageDO pack = null;
        for (KnowledgePackageDO existing : snapshots.packages(actor.getTenantId(), id)) {
            if (explicit != null && !explicit.isEmpty() && existing.getId().equals(explicit))
                pack = existing;
            if ((explicit == null || explicit.isEmpty())
                    && lineage != null
                    && existing.getLineageKey().equals("workorder:" + lineage)) pack = existing;
        }
        if (pack == null && explicit != null && !explicit.isEmpty())
            throw new ApiException(404, "NOT_FOUND", "目标知识包不存在或不属于此集合");
        if (pack == null) {
            pack = new KnowledgePackageDO();
            pack.setId(UUID.randomUUID().toString());
            pack.setTenantId(actor.getTenantId());
            pack.setCollectionId(id);
            String name = input.getPackageName();
            if (name == null || name.trim().isEmpty())
                name =
                        (candidate.getName() == null || candidate.getName().trim().isEmpty())
                                ? "知识包"
                                : candidate.getName();
            pack.setName(IdentityService.text(name, 120, "知识包名称"));
            pack.setLineageKey(
                    lineage == null ? "candidate:" + candidate.getId() : "workorder:" + lineage);
            snapshots.createPackage(pack);
        }
        row.setPackageId(pack.getId());
        row.setBaseReleaseId(
                collection.getActiveReleaseId().isEmpty() ? null : collection.getActiveReleaseId());
        mapper.publish(row);
        audit.audit(actor.getTenantId(), actor.getId(), "knowledge.publish.requested", row.getId());
        return releaseView(mapper.release(actor.getTenantId(), row.getId()));
    }

    /**
     * @param id 同企业集合UUID
     * @return 包名称及当前版本；发布管理或知识阅读资格可见
     * @throws ApiException 无知识动作403或集合无权404
     */
    @Transactional(readOnly = true)
    public List<KnowledgePackageVO> packages(String id) {
        AccountDO actor = identity.require("knowledge.read");
        metadata(actor, id);
        List<KnowledgePackageVO> result = new ArrayList<>();
        for (KnowledgePackageDO pack : snapshots.packages(actor.getTenantId(), id))
            result.add(
                    new KnowledgePackageVO(
                            pack.getId(), pack.getName(), pack.getOriginReleaseId()));
        return result;
    }

    /**
     * @param id 当前集合UUID
     * @return 独立向量状态，不含模型凭证
     * @throws ApiException 无阅读动作或范围时拒绝
     */
    @Transactional(readOnly = true)
    public java.util.Map<String, Object> indexStatus(String id) {
        AccountDO actor = identity.require("knowledge.read");
        readable(actor, id, "KNOWLEDGE");
        return indexes.status(actor.getTenantId(), id);
    }

    /**
     * @param id 已发布集合UUID
     * @return 排队后的安全状态，不改变知识版本
     * @throws ApiException 无发布或知识范围403/404、未配置503、未发布409；请求与审计同事务
     */
    @Transactional
    public java.util.Map<String, Object> rebuild(String id) {
        AccountDO actor = identity.require("knowledge.publish");
        KnowledgeCollectionVO current = readable(actor, id, "KNOWLEDGE");
        if (!embeddings.configured())
            throw new ApiException(503, "SEMANTIC_UNAVAILABLE", "嵌入服务未配置或未授权外发");
        if (current.getActiveReleaseId().isEmpty())
            throw new ApiException(409, "NOT_PUBLISHED", "请先发布知识");
        indexes.enqueue(actor.getTenantId(), actor.getId(), current.getActiveReleaseId());
        audit.audit(actor.getTenantId(), actor.getId(), "knowledge.index.requested", id);
        return indexes.status(actor.getTenantId(), id);
    }

    /**
     * @param id 集合UUID
     * @return 已授权有限发布历史
     * @throws ApiException 无管理或集合阅读权404，无动作403
     */
    @Transactional(readOnly = true)
    public List<KnowledgeReleaseVO> releases(String id) {
        AccountDO actor = identity.require("knowledge.read");
        metadata(actor, id);
        List<KnowledgeReleaseVO> result = new ArrayList<>();
        for (KnowledgeReleaseDO row : mapper.releases(actor.getTenantId(), id))
            result.add(releaseView(row));
        return result;
    }

    /**
     * @param id 集合UUID
     * @param release 目标同集合READY版本，空串停止提供
     * @param revision 当前集合版本
     * @return 原子切换后的集合
     * @throws ApiException 版本409、无发布动作403、无效目标404；未完成构建不能激活
     */
    @Transactional
    public KnowledgeCollectionVO activate(String id, String release, int revision) {
        AccountDO actor = identity.require("knowledge.publish");
        collection(actor, id);
        if (release != null && !release.isEmpty()) {
            KnowledgeReleaseDO target = mapper.release(actor.getTenantId(), release);
            if (target == null
                    || !id.equals(target.getCollectionId())
                    || !"READY".equals(target.getState()))
                throw new ApiException(404, "NOT_FOUND", "已就绪版本不存在");
        }
        if (mapper.activate(
                        actor.getTenantId(),
                        id,
                        release == null || release.isEmpty() ? null : release,
                        revision)
                != 1) conflict();
        audit.audit(actor.getTenantId(), actor.getId(), "knowledge.active.changed", id);
        return collection(actor, id);
    }

    /**
     * @param page 起始1页码
     * @param query 业务问题
     * @param kind 可选类别
     * @param systemId 可选所属系统
     * @return 全部当前可读集合的检索结果，不因管理资格放宽内容授权
     * @throws ApiException 无knowledge.read动作403或参数400
     */
    @Transactional(readOnly = true)
    public List<KnowledgeEntryVO> global(int page, String query, String kind, String systemId) {
        AccountDO actor = identity.require("knowledge.read");
        return queries.global(actor.getTenantId(), actor.getId(), page, query, kind, systemId);
    }

    /**
     * @param id 已授权集合
     * @param page 起始1页码
     * @param query 中文字面关键词，空串列出
     * @param kind 精确类别，空串不限
     * @param mode keyword或semantic
     * @return 仅激活版本业务条目，最多20条，不包含证据
     * @throws ApiException 无知识动作403、无集合阅读权404、未发布409
     */
    @Transactional(readOnly = true)
    public List<KnowledgeEntryVO> search(
            String id, int page, String query, String kind, String mode) {
        return search(id, page, query, kind, mode, "");
    }

    /**
     * @param id 已授权集合
     * @param page 起始1页码
     * @param query 业务问题
     * @param kind 可选类别
     * @param mode 明确检索方式
     * @param pack 可选知识包UUID
     * @return 过滤后的当前版本分页
     * @throws ApiException 当前动作或资源失效、参数无效
     */
    @Transactional(readOnly = true)
    public List<KnowledgeEntryVO> search(
            String id, int page, String query, String kind, String mode, String pack) {
        AccountDO actor = identity.require("knowledge.read");
        page(page);
        readable(actor, id, "KNOWLEDGE");
        if ("hybrid".equals(mode))
            return queries.hybrid(actor.getTenantId(), id, page, query, kind, pack);
        if ("semantic".equals(mode))
            return queries.semantic(actor.getTenantId(), id, page, query, kind, pack);
        if (!"keyword".equals(mode)) throw new ApiException(400, "INVALID_QUERY", "检索方式无效");
        return queries.search(actor.getTenantId(), id, page, query, kind, pack);
    }

    /**
     * @param id 集合UUID
     * @param page 起始1页码
     * @param query 业务问题
     * @param kind 可选类别
     * @param pack 可选包UUID
     * @return 只在已授权集合内融合检索的结果，无证据
     * @throws ApiException 无动作403或对象404，参数400
     */
    @Transactional(readOnly = true)
    public List<KnowledgeEntryVO> hybrid(
            String id, int page, String query, String kind, String pack) {
        AccountDO actor = identity.require("knowledge.read");
        readable(actor, id, "KNOWLEDGE");
        return queries.hybrid(actor.getTenantId(), id, page, query, kind, pack);
    }

    /**
     * @param id 已授权集合
     * @param key 当前版本内条目键
     * @return 明确关联，无证据；当前内容授权逐次检查
     * @throws ApiException 无动作403或范围404
     */
    @Transactional(readOnly = true)
    public List<KnowledgeEntryVO> related(String id, String key) {
        AccountDO actor = identity.require("knowledge.read");
        readable(actor, id, "KNOWLEDGE");
        return queries.related(actor.getTenantId(), id, key);
    }

    /**
     * @param id 集合UUID
     * @param key 精确条目键
     * @return 当前授权条目元数据与正文，不受列表分页影响
     * @throws ApiException 当前授权失效或条目不存在
     */
    @Transactional(readOnly = true)
    public KnowledgeEntryVO entry(String id, String key) {
        AccountDO actor = identity.require("knowledge.read");
        readable(actor, id, "KNOWLEDGE");
        return queries.get(actor.getTenantId(), id, key);
    }

    /**
     * @param id 集合UUID
     * @param key 精确版本内条目键
     * @param evidence 是否读取独立证据
     * @param expectedRelease 可选客户端阅读版本，空串采用当前；非空与当前不同则409，防止跨版本证据拼接
     * @return 业务或证据JSON字符串；证据未提供时空对象
     * @throws ApiException 无动作403、对象404、未发布409；不提供原包下载
     */
    @Transactional(readOnly = true)
    public String read(String id, String key, boolean evidence, String expectedRelease) {
        AccountDO actor = identity.require(evidence ? "knowledge.evidence.read" : "knowledge.read");
        KnowledgeCollectionVO collection = readable(actor, id, "KNOWLEDGE");
        if (evidence) readable(actor, id, "EVIDENCE");
        if (collection.getActiveReleaseId().isEmpty())
            throw new ApiException(409, "NOT_PUBLISHED", "该集合尚未发布");
        if (expectedRelease != null
                && !expectedRelease.isEmpty()
                && !expectedRelease.equals(collection.getActiveReleaseId()))
            throw new ApiException(409, "KNOWLEDGE_CHANGED", "知识版本已变化，请重新检索");
        KnowledgeEntryDO row = mapper.one(collection.getActiveReleaseId(), key, evidence);
        if (row == null) throw new ApiException(404, "NOT_FOUND", "知识条目不存在");
        return evidence ? row.getEvidence() : row.getBody();
    }

    /**
     * @param actor 当前启用成员
     * @param id 集合UUID
     * @return 同企业元数据
     * @throws ApiException 无同企业集合404
     */
    private KnowledgeCollectionVO collection(AccountDO actor, String id) {
        KnowledgeCollectionVO row = mapper.collection(actor.getTenantId(), id);
        if (row == null) throw new ApiException(404, "NOT_FOUND", "知识集合不存在或不可访问");
        return row;
    }

    /**
     * @param actor 当前成员
     * @param id 集合UUID
     * @param capability 独立资源能力
     * @return 已授权集合快照
     * @throws ApiException 无授权404，不泄露集合存在性
     */
    private KnowledgeCollectionVO readable(AccountDO actor, String id, String capability) {
        KnowledgeCollectionVO row = collection(actor, id);
        if (mapper.allowed(actor.getTenantId(), actor.getId(), id, capability) != 1)
            throw new ApiException(404, "NOT_FOUND", "知识集合不存在或不可访问");
        return row;
    }

    /**
     * @param actor 当前成员
     * @param id 集合UUID
     * @throws ApiException 无管理动作且无知识阅读范围404；仅元数据门禁
     */
    private void metadata(AccountDO actor, String id) {
        List<String> permissions = identity.permissions(actor);
        if (permissions.contains("knowledge.publish") || permissions.contains("knowledge.grant"))
            collection(actor, id);
        else readable(actor, id, "KNOWLEDGE");
    }

    /**
     * @param row 内部发布记录
     * @return 移除租约和身份的状态摘要
     */
    private KnowledgeReleaseVO releaseView(KnowledgeReleaseDO row) {
        return new KnowledgeReleaseVO(
                row.getId(),
                row.getCollectionId(),
                row.getCandidateId(),
                row.getReviewId(),
                row.getDigest(),
                row.getState(),
                row.getMessage(),
                row.getCreatedAt(),
                row.getReviewArtifactId() != null);
    }

    /**
     * @param row 已授权且不含证据的条目
     * @return 公开知识结果，保留版本和包内定位
     */
    private KnowledgeEntryVO entryView(KnowledgeEntryDO row) {
        return new KnowledgeEntryVO(
                row.getReleaseId(),
                row.getEntryKey(),
                row.getKnowledgeId(),
                row.getKind(),
                row.getTitle(),
                row.getAssetPath(),
                row.getBody(),
                row.getPackageId() == null ? "" : row.getPackageId(),
                row.getOriginReleaseId() == null ? row.getReleaseId() : row.getOriginReleaseId(),
                row.getCollectionId() == null ? "" : row.getCollectionId(),
                row.getCollectionName() == null ? "" : row.getCollectionName());
    }

    /**
     * @param value 用户关键词，null等同空串
     * @return 有界字面ILIKE转义内容
     * @throws ApiException 超过120字符400
     */
    private String keyword(String value) {
        return SearchKeywords.normalize(value)
                .replace("\\", "\\\\")
                .replace("%", "\\%")
                .replace("_", "\\_");
    }

    /**
     * @param page 起始1页码
     * @throws ApiException 超出范围400
     */
    private void page(int page) {
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
    }

    /**
     * @throws ApiException 集合版本或审核绑定变化409，调用方重新读取后决定
     */
    private void conflict() {
        throw new ApiException(409, "KNOWLEDGE_CHANGED", "知识集合或绑定版本已变化，请重新加载");
    }

    /**
     * @param id 同企业知识集合UUID
     * @param revision 用户确认的集合版本
     * @throws ApiException 无删除动作403、目标404、活动发布/在途构建/旧版本409；企业锁内逻辑删除和审计同事务，检索与MCP下一请求失效，历史投影保留，无恢复
     */
    @Transactional
    public void delete(String id, int revision) {
        AccountDO currentActor = identity.require("knowledge.delete");
        if (!collection(currentActor, id).getSystemId().isEmpty())
            throw new ApiException(409, "SYSTEM_KNOWLEDGE_MANAGED", "系统知识库不能独立删除，请管理发布内容或系统生命周期");
        AccountDO actor = identity.require("knowledge.delete");
        metadata(actor, id);
        KnowledgeCollectionVO row = collection(actor, id);
        if (row.getRevision() != revision) conflict();
        if (mapper.deletionBlockers(actor.getTenantId(), id) > 0)
            throw new ApiException(409, "RESOURCE_IN_USE", "请先停止发布，并等待发布构建完成后删除");
        if (mapper.markDeleted(actor.getTenantId(), id, revision) != 1) conflict();
        audit.audit(actor.getTenantId(), actor.getId(), "knowledge.deleted", id);
    }
}
