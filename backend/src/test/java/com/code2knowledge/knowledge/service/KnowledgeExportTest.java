package com.code2knowledge.knowledge.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.domain.vo.*;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;

/** 发布知识导出回归；使用安全阅读投影验证目录隔离、快照一致性与读前读后授权。 */
class KnowledgeExportTest {
    /** 当前会话权限服务。 */
    private final IdentityService identity = mock(IdentityService.class);

    /** 集合与资源授权查询。 */
    private final KnowledgeMapper mapper = mock(KnowledgeMapper.class);

    /** 不可变发布成员查询。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper snapshots =
            mock(com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper.class);

    /** 每包一次安全投影。 */
    private final KnowledgePackageService reader = mock(KnowledgePackageService.class);

    /** 原始包不可变引用，正文使用隔离投影。 */
    private final com.code2knowledge.candidate.domain.entity.CandidateDO candidate =
            new com.code2knowledge.candidate.domain.entity.CandidateDO();

    /** 真实导出方法使用临时ZIP，不访问真实对象存储。 */
    private final KnowledgeContentService service =
            new KnowledgeContentService(
                    snapshots,
                    reader,
                    null,
                    identity,
                    new KnowledgeAccessService(identity, mapper));

    /**
     * 初始化可读集合；两个同名包仍按稳定ID分别导出。
     *
     * @throws Exception 隔离投影配置失败
     */
    KnowledgeExportTest() throws Exception {
        AccountDO actor = new AccountDO();
        actor.setTenantId("tenant");
        actor.setId("actor");
        when(identity.require("knowledge.read")).thenReturn(actor);
        when(mapper.collection("tenant", "collection"))
                .thenReturn(new KnowledgeCollectionVO("collection", "知识", "release", 1));
        when(mapper.allowed("tenant", "actor", "collection", "KNOWLEDGE")).thenReturn(1);
        com.code2knowledge.knowledge.domain.entity.KnowledgePackageDO first =
                new com.code2knowledge.knowledge.domain.entity.KnowledgePackageDO();
        first.setId("pack-a");
        com.code2knowledge.knowledge.domain.entity.KnowledgePackageDO second =
                new com.code2knowledge.knowledge.domain.entity.KnowledgePackageDO();
        second.setId("pack-b");
        when(snapshots.snapshotPackages("tenant", "collection", "release"))
                .thenReturn(Arrays.asList(first, second));
        when(snapshots.publishedCandidate("release", "pack-a")).thenReturn(candidate);
        when(snapshots.publishedCandidate("release", "pack-b")).thenReturn(candidate);
        when(reader.publishedFiles(candidate))
                .thenReturn(java.util.Collections.singletonMap("domains/overview.md", "# 已发布知识"));
    }

    /**
     * ZIP仅包含安全投影且保留目录；不请求证据或原候选服务。
     *
     * @throws Exception ZIP解码失败时测试失败
     */
    @Test
    void exportsBothPackagesWithoutNameCollision() throws Exception {
        try (ZipInputStream zip =
                new ZipInputStream(
                        service.export("collection", "release").getInputStream(),
                        StandardCharsets.UTF_8)) {
            assertEquals("pack-a/domains/overview.md", zip.getNextEntry().getName());
            assertEquals("# 已发布知识", new String(zip.readAllBytes(), StandardCharsets.UTF_8));
            assertEquals("pack-b/domains/overview.md", zip.getNextEntry().getName());
            assertEquals("# 已发布知识", new String(zip.readAllBytes(), StandardCharsets.UTF_8));
            assertNull(zip.getNextEntry());
        }
        verify(snapshots).snapshotPackages("tenant", "collection", "release");
        verify(snapshots, never()).packages(anyString(), anyString());
        verify(reader, times(2)).publishedFiles(candidate);
        verify(mapper, times(4)).allowed("tenant", "actor", "collection", "KNOWLEDGE");
    }

    /** 失权、未发布及过期快照在组包前拒绝；没有部分下载。 */
    @Test
    void refusesMissingPermissionAndChangedOrStoppedRelease() {
        when(mapper.allowed("tenant", "actor", "collection", "KNOWLEDGE")).thenReturn(0);
        assertThrows(ApiException.class, () -> service.export("collection", "release"));
        when(mapper.allowed("tenant", "actor", "collection", "KNOWLEDGE")).thenReturn(1);
        assertThrows(ApiException.class, () -> service.export("collection", "old-release"));
        assertThrows(ApiException.class, () -> service.export("collection", ""));
        when(mapper.collection("tenant", "collection"))
                .thenReturn(new KnowledgeCollectionVO("collection", "知识", "", 1));
        assertThrows(ApiException.class, () -> service.export("collection", "release"));
        verify(snapshots, never()).snapshotPackages(anyString(), anyString(), anyString());
    }

    /** 导出期间撤权或切换发布均拒绝整个结果，不能返回已缓冲的旧知识。 */
    @Test
    void rechecksAuthorizationAndReleaseBeforeReturningArchive() {
        when(mapper.allowed("tenant", "actor", "collection", "KNOWLEDGE")).thenReturn(1, 0);
        assertThrows(ApiException.class, () -> service.export("collection", "release"));
        when(mapper.allowed("tenant", "actor", "collection", "KNOWLEDGE")).thenReturn(1);
        when(mapper.collection("tenant", "collection"))
                .thenReturn(
                        new KnowledgeCollectionVO("collection", "知识", "release", 1),
                        new KnowledgeCollectionVO("collection", "知识", "next", 2));
        assertThrows(ApiException.class, () -> service.export("collection", "release"));
    }

    /**
     * 非法包标识和路径穿越不能生成可解压的危险文件。
     *
     * @throws Exception 隔离投影配置失败
     */
    @Test
    void rejectsUnsafeArchivePaths() throws Exception {
        for (String path :
                Arrays.asList(
                        "domains/../secret.md",
                        "domains/./secret.md",
                        "domains//secret.md",
                        "domains/a\n.md")) {
            when(reader.publishedFiles(candidate))
                    .thenReturn(java.util.Collections.singletonMap(path, "知识"));
            assertThrows(ApiException.class, () -> service.export("collection", "release"));
        }
    }
}
