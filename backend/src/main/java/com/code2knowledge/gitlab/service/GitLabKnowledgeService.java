package com.code2knowledge.gitlab.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.domain.vo.CandidateVO;
import com.code2knowledge.candidate.service.*;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.gitlab.domain.dto.*;
import com.code2knowledge.gitlab.domain.entity.*;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.knowledge.mapper.KnowledgeSnapshotMapper;
import com.fasterxml.jackson.databind.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** GitLab知识交付协调；外部IO不持数据库事务，前后重查权限和配置；候选导入仍复用共享契约、对象快照及原审核发布，不自动批准。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class GitLabKnowledgeService {
    /** 系统知识库元数据端口，不访问正文。 */
    private final com.code2knowledge.knowledge.mapper.KnowledgeMapper knowledge;

    /**
     * @param collection 当前授权库 @return 显式系统UUID @throws
     *     com.code2knowledge.common.exception.ApiException 历史库未关联时拒绝
     */
    private String knowledgeSystem(String collection) {
        com.code2knowledge.identity.domain.entity.AccountDO actor =
                access.actor(collection, "candidate.import");
        String system = knowledge.collection(actor.getTenantId(), collection).getSystemId();
        if (system.isEmpty())
            throw new com.code2knowledge.common.exception.ApiException(
                    409, "SYSTEM_REQUIRED", "请先关联所属系统");
        return system;
    }

    /** 短事务当前身份、版本及审计。 */
    private final GitLabAccessService access;

    /** 固定API适配，不拉取源码仓库。 */
    private final GitLabClient gitlab;

    /** 候选导入和共享校验器，不绕过来源授权。 */
    private final CandidateService candidates;

    /** 外部读取前验证导入及来源分析动作。 */
    private final CandidateAccessService candidateAccess;

    /** 不可变原包批量读取。 */
    private final CandidateContentService contents;

    /** 发布快照到原始候选绑定。 */
    private final KnowledgeSnapshotMapper snapshots;

    /** 报告解析及幂等输入规范化。 */
    private final ObjectMapper json;

    /**
     * @param collection 知识集合UUID
     * @return 固定commit、关联版本及校验报告；不持久导入
     * @throws Exception 连接、权限、来源或契约失败
     */
    public Map<String, Object> inspect(String collection) throws Exception {
        return inspect(collection, null);
    }

    /**
     * @param collection 集合UUID
     * @param input 扫描选中的根和版本；null保持原单根入口
     * @return 固定提交报告，单根失败不影响其他根
     * @throws Exception 失权、配置变化、范围越界、契约或网络失败
     */
    public Map<String, Object> inspect(String collection, GitLabSelectionDTO input)
            throws Exception {
        candidateAccess.browserTenant();
        GitLabBindingDO original =
                access.binding(
                        collection, input == null ? null : input.getRevision(), "candidate.import");
        GitLabBindingDO binding = selected(original, input == null ? null : input.getDirectory());
        String commit = fixedCommit(binding, input == null ? null : input.getCommit());
        JsonNode report = candidates.inspectBrowser(gitlab.archive(binding, commit));
        access.binding(collection, binding.getRevision(), "candidate.import");
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("commit", commit);
        result.put("revision", binding.getRevision());
        result.put("report", report);
        return result;
    }

    /**
     * @param collection 集合UUID
     * @param input 分页提交和版本；首次可空，不接收任意仓库
     * @return 本页知识根、下一页、固定commit和配置版本，无正文
     * @throws Exception RBAC及集合双ACL、版本、网络错误；每页读取前后重查，不跨网络持事务
     */
    public Map<String, Object> scan(String collection, GitLabSelectionDTO input) throws Exception {
        candidateAccess.browserTenant();
        int page = input == null || input.getPage() == null ? 1 : input.getPage();
        if (page > 1 && (input.getCommit() == null || input.getRevision() == null))
            throw new ApiException(400, "INVALID_GITLAB_SCAN", "后续扫描须使用固定提交和配置版本");
        GitLabBindingDO binding =
                access.binding(
                        collection, input == null ? null : input.getRevision(), "candidate.import");
        String commit = fixedCommit(binding, input == null ? null : input.getCommit());
        Map<String, Object> result = gitlab.scan(binding, commit, page);
        access.binding(collection, binding.getRevision(), "candidate.import");
        result.put("commit", commit);
        result.put("revision", binding.getRevision());
        return result;
    }

    /**
     * @param collection 集合UUID
     * @return 已授权项目分支的真实API连通结果，无凭证、地址或正文
     * @throws Exception 管理动作、配置、身份或网络失败；不写远端，不承诺回写权限已验证
     */
    public Map<String, Object> check(String collection) throws Exception {
        GitLabBindingDO binding = access.binding(collection, null, "knowledge.grant");
        String commit = gitlab.commit(binding, binding.getBranch());
        access.binding(collection, binding.getRevision(), "knowledge.grant");
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("commit", commit);
        result.put("revision", binding.getRevision());
        result.put("status", "CONNECTED");
        return result;
    }

    /**
     * @param binding 已授权配置
     * @param commit 用户已固定的完整提交，null时解析当前基线
     * @return 完整提交，不接受短哈希或分支表达式
     * @throws Exception 提交格式400或远端失败
     */
    private String fixedCommit(GitLabBindingDO binding, String commit) throws Exception {
        if (commit == null) return gitlab.commit(binding, binding.getBranch());
        if (!commit.matches("[a-f0-9]{40}|[a-f0-9]{64}"))
            throw new ApiException(400, "INVALID_GITLAB_COMMIT", "请重新扫描知识目录");
        return commit;
    }

    /**
     * @param source 当前可信配置，不原位修改
     * @param directory 扫描返回的子根；null使用配置根
     * @return 同项目同版本且范围缩小的配置副本
     * @throws ApiException 无效路径400、越过关联目录403
     */
    private GitLabBindingDO selected(GitLabBindingDO source, String directory) {
        if (directory == null) return source;
        if (directory.length() > 512
                || (!directory.isEmpty()
                        && !directory.matches(
                                "[A-Za-z0-9_\\p{IsHan}.-]+(?:/[A-Za-z0-9_\\p{IsHan}.-]+)*"))
                || Arrays.stream(directory.split("/", -1))
                        .anyMatch(p -> p.equals(".") || p.equals("..")))
            throw new ApiException(400, "INVALID_GITLAB_DIRECTORY", "知识目录无效");
        if (!source.getDirectory().isEmpty()
                && !directory.equals(source.getDirectory())
                && !directory.startsWith(source.getDirectory() + "/"))
            throw new ApiException(403, "GITLAB_DIRECTORY_FORBIDDEN", "知识目录不在关联范围内");
        GitLabBindingDO result = new GitLabBindingDO();
        result.setTenantId(source.getTenantId());
        result.setCollectionId(source.getCollectionId());
        result.setProfileId(source.getProfileId());
        result.setProjectId(source.getProjectId());
        result.setBranch(source.getBranch());
        result.setRevision(source.getRevision());
        result.setDirectory(directory);
        return result;
    }

    /**
     * @param collection 集合UUID
     * @param input 预览commit及全部来源映射
     * @return 幂等私有候选；同人同commit和映射不重复创建
     * @throws Exception 失权、关联变化或校验失败；不持锁等待GitLab
     */
    public CandidateVO receive(String collection, GitLabImportDTO input) throws Exception {
        if (input == null
                || input.getRevision() == null
                || input.getCommit() == null
                || !input.getCommit().matches("[a-f0-9]{40}|[a-f0-9]{64}")
                || input.getBindings() == null)
            throw new ApiException(400, "INVALID_GITLAB_IMPORT", "请先检查GitLab知识目录并完成来源关联");
        candidateAccess.browserTenant();
        GitLabBindingDO binding =
                selected(
                        access.binding(collection, input.getRevision(), "candidate.import"),
                        input.getDirectory());
        AccountDO actor = access.actor(collection, "candidate.import");
        List<String> keys = new ArrayList<>();
        for (com.code2knowledge.candidate.domain.dto.CandidateSourceDTO source :
                input.getBindings()) keys.add(json.writeValueAsString(source));
        Collections.sort(keys);
        String key =
                UUID.nameUUIDFromBytes(
                                (actor.getTenantId()
                                                + "|"
                                                + actor.getId()
                                                + "|"
                                                + collection
                                                + "|"
                                                + binding.getRevision()
                                                + "|"
                                                + input.getCommit()
                                                + "|"
                                                + binding.getDirectory()
                                                + "|"
                                                + String.join("|", keys))
                                        .getBytes(StandardCharsets.UTF_8))
                        .toString();
        byte[] archive = gitlab.archive(binding, input.getCommit());
        access.binding(collection, binding.getRevision(), "candidate.import");
        CandidateVO candidate =
                candidates.receiveBrowser(
                        key, input.getBindings(), archive, knowledgeSystem(collection));
        GitLabTransferDO row =
                receipt(
                        binding,
                        actor,
                        key,
                        "IMPORT",
                        input.getCommit(),
                        "",
                        candidate.getId(),
                        input.getCommit(),
                        binding.getBranch());
        access.receipt(row, "candidate.import");
        return candidate;
    }

    /**
     * @param collection 集合UUID
     * @param input 当前发布快照、包及配置版本
     * @return 独立分支及已确认commit；失败不回滚或影响原发布与索引，可同版本重试
     * @throws Exception 权限、对象、远端冲突或网络失败
     */
    public Map<String, Object> write(String collection, GitLabExportDTO input) throws Exception {
        if (input == null
                || input.getRevision() == null
                || input.getPackageId() == null
                || !input.getPackageId().matches("[a-f0-9-]{36}"))
            throw new ApiException(400, "INVALID_GITLAB_EXPORT", "请选择当前已发布知识包");
        GitLabBindingDO binding =
                access.exportable(collection, input.getReleaseId(), input.getRevision());
        AccountDO actor = access.actor(collection, "knowledge.publish");
        CandidateDO candidate =
                snapshots.publishedCandidate(input.getReleaseId(), input.getPackageId());
        if (candidate == null || !actor.getTenantId().equals(candidate.getTenantId()))
            throw new ApiException(404, "NOT_FOUND", "发布知识包不存在");
        Set<String> paths = new TreeSet<>();
        for (JsonNode asset : json.readTree(candidate.getReport()).path("assets"))
            paths.add(asset.path("path").asText());
        Map<String, String> files = new TreeMap<>();
        for (Map.Entry<String, com.code2knowledge.candidate.domain.vo.CandidateContentVO> entry :
                contents.readMany(candidate, paths).entrySet())
            files.put(entry.getKey(), entry.getValue().getContent());
        access.exportable(collection, input.getReleaseId(), input.getRevision());
        String branch =
                "c2k/"
                        + input.getPackageId()
                        + "/"
                        + input.getReleaseId()
                        + "-"
                        + binding.getRevision();
        String commit =
                gitlab.write(
                        binding,
                        branch,
                        gitlab.commit(binding, binding.getBranch()),
                        files,
                        input.getPackageId());
        access.exportable(collection, input.getReleaseId(), input.getRevision());
        String key =
                UUID.nameUUIDFromBytes(
                                (actor.getTenantId() + "|" + collection + "|" + branch)
                                        .getBytes(StandardCharsets.UTF_8))
                        .toString();
        access.receipt(
                receipt(
                        binding,
                        actor,
                        key,
                        "EXPORT",
                        input.getReleaseId(),
                        input.getPackageId(),
                        "",
                        commit,
                        branch),
                "knowledge.publish");
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("branch", branch);
        result.put("commit", commit);
        return result;
    }

    /**
     * @param b 可信关联
     * @param actor 可信身份
     * @param id 幂等UUID
     * @param direction IMPORT或EXPORT
     * @param version 固定来源版本
     * @param pack 导出包或空串
     * @param candidate 导入候选或空串
     * @param commit 远端已确认commit
     * @param branch 远端分支
     * @return 无秘密内部回执
     */
    private GitLabTransferDO receipt(
            GitLabBindingDO b,
            AccountDO actor,
            String id,
            String direction,
            String version,
            String pack,
            String candidate,
            String commit,
            String branch) {
        GitLabTransferDO row = new GitLabTransferDO();
        row.setId(id);
        row.setTenantId(actor.getTenantId());
        row.setActorId(actor.getId());
        row.setCollectionId(b.getCollectionId());
        row.setBindingRevision(b.getRevision());
        row.setProfileId(b.getProfileId());
        row.setProjectId(b.getProjectId());
        row.setDirectory(
                "EXPORT".equals(direction)
                        ? (b.getDirectory().isEmpty() ? "" : b.getDirectory() + "/")
                                + "packages/"
                                + pack
                        : b.getDirectory());
        row.setDirection(direction);
        row.setVersion(version);
        row.setPackageId(pack);
        row.setCandidateId(candidate);
        row.setRemoteCommit(commit);
        row.setRemoteBranch(branch);
        return row;
    }
}
