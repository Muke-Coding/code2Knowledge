package com.code2knowledge.knowledge.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.domain.dto.*;
import com.code2knowledge.knowledge.domain.entity.*;
import com.code2knowledge.knowledge.domain.vo.*;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 读取和导出固定发布版本，完成后复核权限。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
class KnowledgeContentService {
    /** 多包快照持久化，不按名称推测身份。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper snapshots;

    /** 发布文件知识投影；不开放原包和证据字段。 */
    private final KnowledgePackageService packageReader;

    /** 不可变文件清单解析器，不接收调用者提供的对象位置。 */
    private final com.fasterxml.jackson.databind.ObjectMapper json;

    /** 当前启用会话与动作，写事务持企业锁。 */
    private final IdentityService identity;

    /** 集合归属、元数据和独立阅读权限校验。 */
    private final KnowledgeAccessService acl;

    /**
     * @param id 同企业集合UUID
     * @return 当前发布内全部白名单文件，按包和清单排序；无证据正文
     * @throws ApiException 无动作403、无知识授权404、未发布409、损坏清单503
     */
    List<KnowledgeFileVO> files(String id) {
        AccountDO actor = identity.require("knowledge.read");
        KnowledgeCollectionVO current = acl.readable(actor, id, "KNOWLEDGE");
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
        published(acl.readable(identity.require("knowledge.read"), id, "KNOWLEDGE"), release);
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
    KnowledgeFileContentVO file(String id, String pack, String path, String expected) {
        AccountDO actor = identity.require("knowledge.read");
        String release = published(acl.readable(actor, id, "KNOWLEDGE"), expected);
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
        published(acl.readable(identity.require("knowledge.read"), id, "KNOWLEDGE"), release);
        return new KnowledgeFileContentVO(release, pack, path, content);
    }

    /**
     * @param id 当前集合UUID，不为空
     * @param expected 必填发布快照UUID，不允许导出过程中混入其他版本
     * @return 当前知识阅读投影的临时ZIP资源；以稳定包UUID分目录，流关闭时删除，不包含原料或独立证据
     * @throws ApiException 无动作403、无集合范围404、未发布或版本变化409、对象损坏503；无写事务，结束前重查会话和ACL
     */
    org.springframework.core.io.InputStreamResource export(String id, String expected) {
        AccountDO actor = identity.require("knowledge.read");
        if (expected == null || expected.isEmpty())
            throw new ApiException(400, "RELEASE_REQUIRED", "请提供发布版本");
        String release = published(acl.readable(actor, id, "KNOWLEDGE"), expected);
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
                            acl.readable(identity.require("knowledge.read"), id, "KNOWLEDGE"),
                            release);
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
            published(acl.readable(identity.require("knowledge.read"), id, "KNOWLEDGE"), release);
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
    String published(KnowledgeCollectionVO current, String expected) {
        if (current.getActiveReleaseId().isEmpty())
            throw new ApiException(409, "NOT_PUBLISHED", "该集合尚未发布");
        if (expected != null
                && !expected.isEmpty()
                && !expected.equals(current.getActiveReleaseId()))
            throw new ApiException(409, "KNOWLEDGE_CHANGED", "知识版本已变化，请刷新目录");
        return current.getActiveReleaseId();
    }
}
