package com.code2knowledge.gitlab.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.gitlab.domain.dto.GitLabBindingDTO;
import com.code2knowledge.gitlab.domain.entity.*;
import com.code2knowledge.gitlab.mapper.GitLabMapper;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** GitLab短事务鉴权及关联持久化；企业锁保护配置版本和审计，不跨网络持锁，不提供知识或源码越权。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class GitLabAccessService {
    /** 当前启用身份和RBAC动作。 */
    private final IdentityService identity;

    /** 企业内GitLab配置及回执。 */
    private final GitLabMapper mapper;

    /** 集合墓碑及独立知识ACL。 */
    private final KnowledgeMapper knowledge;

    /** 部署企业连接白名单。 */
    private final GitLabProfiles profiles;

    /** 同事务审计，内容仅固定动作和集合UUID。 */
    private final IdentityMapper audit;

    /**
     * @param collection 本企业集合UUID
     * @param action 固定业务动作
     * @return 当前可信身份
     * @throws ApiException 动作403或跨企业/删除集合404；导入同时要求分析及证据动作、集合知识与证据ACL
     */
    public AccountDO actor(String collection, String action) {
        AccountDO actor = identity.require(action);
        if (knowledge.collection(actor.getTenantId(), collection) == null)
            throw new ApiException(404, "NOT_FOUND", "知识集合不存在或不可访问");
        if ("candidate.import".equals(action)) {
            identity.require("source.analyze");
            identity.require("knowledge.evidence.read");
            if (knowledge.allowed(actor.getTenantId(), actor.getId(), collection, "KNOWLEDGE") != 1
                    || knowledge.allowed(actor.getTenantId(), actor.getId(), collection, "EVIDENCE")
                            != 1) throw new ApiException(404, "NOT_FOUND", "GitLab知识与证据不可访问");
        }
        return actor;
    }

    /**
     * @param collection 已授权集合
     * @param action 读取配置使用的业务动作
     * @return 当前配置或未配置模板，版本墓碑保留
     * @throws ApiException 无动作或集合范围
     */
    public Map<String, Object> settings(String collection, String action) {
        AccountDO actor = actor(collection, action);
        GitLabBindingDO row = mapper.binding(actor.getTenantId(), collection);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("profileId", row == null ? "" : row.getProfileId());
        result.put("projectId", row == null ? "" : row.getProjectId());
        result.put("branch", row == null ? "main" : row.getBranch());
        result.put("directory", row == null ? "" : row.getDirectory());
        result.put("revision", row == null ? 0 : row.getRevision());
        result.put("profiles", profiles.list(actor.getTenantId()));
        return result;
    }

    /**
     * @param collection 集合UUID
     * @param input 显式关联和期望版本，不含凭证
     * @return 新版本
     * @throws ApiException 参数400、配置404、并发409；短事务内审计，无网络
     */
    @Transactional
    public Map<String, Object> save(String collection, GitLabBindingDTO input) {
        AccountDO actor = actor(collection, "knowledge.grant");
        if (input == null
                || input.getRevision() == null
                || input.getProfileId() == null
                || input.getProjectId() == null
                || !input.getProjectId().matches("[1-9][0-9]{0,18}")
                || input.getBranch() == null
                || !input.getBranch().matches("[A-Za-z0-9_][A-Za-z0-9_./-]{0,199}")
                || input.getBranch().contains("..")
                || input.getBranch().contains("//")
                || input.getBranch().endsWith("/")
                || input.getBranch().endsWith(".")
                || input.getBranch().endsWith(".lock")
                || input.getDirectory() == null
                || input.getDirectory().length() > 512
                || (!input.getDirectory().isEmpty()
                        && !input.getDirectory()
                                .matches("[A-Za-z0-9_\\p{IsHan}-]+(?:/[A-Za-z0-9_\\p{IsHan}-]+)*")))
            throw new ApiException(400, "INVALID_GITLAB_BINDING", "请填写有效的项目ID、分支和知识目录");
        profiles.get(actor.getTenantId(), input.getProfileId());
        GitLabBindingDO old = mapper.binding(actor.getTenantId(), collection);
        if ((old == null ? 0 : old.getRevision()) != input.getRevision()) throw changed();
        GitLabBindingDO row = new GitLabBindingDO();
        row.setTenantId(actor.getTenantId());
        row.setCollectionId(collection);
        row.setProfileId(input.getProfileId());
        row.setProjectId(input.getProjectId());
        row.setBranch(input.getBranch());
        row.setDirectory(input.getDirectory());
        row.setRevision(input.getRevision() + 1);
        mapper.save(row);
        audit.audit(actor.getTenantId(), actor.getId(), "GITLAB_BINDING_UPDATED", collection);
        return settings(collection, "knowledge.grant");
    }

    /**
     * @param collection 集合UUID
     * @param revision 当前关联版本
     * @throws ApiException 无动作403或并发409；只停用关联，不删除历史与快照
     */
    @Transactional
    public void delete(String collection, int revision) {
        AccountDO actor = actor(collection, "knowledge.grant");
        if (mapper.delete(actor.getTenantId(), collection, revision) != 1) throw changed();
        audit.audit(actor.getTenantId(), actor.getId(), "GITLAB_BINDING_REMOVED", collection);
    }

    /**
     * @param collection 集合UUID
     * @param revision 预览配置版本，null表示最新
     * @param action 固定动作
     * @return 当前授权关联，不返回浏览器
     * @throws ApiException 缺关联409、配置变化409或失权403
     */
    public GitLabBindingDO binding(String collection, Integer revision, String action) {
        AccountDO actor = actor(collection, action);
        GitLabBindingDO row = mapper.binding(actor.getTenantId(), collection);
        if (row == null || row.getProfileId().isEmpty())
            throw new ApiException(409, "GITLAB_NOT_CONFIGURED", "请先在知识库设置中关联GitLab");
        if (revision != null && row.getRevision() != revision) throw changed();
        profiles.get(actor.getTenantId(), row.getProfileId());
        return row;
    }

    /**
     * @param collection 已授权集合
     * @return 最近20条非秘密传输回执；只供配置管理人员查看
     */
    public List<Map<String, Object>> history(String collection) {
        AccountDO actor = actor(collection, "knowledge.grant");
        List<Map<String, Object>> result = new ArrayList<>();
        for (GitLabTransferDO row : mapper.history(actor.getTenantId(), collection)) {
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("id", row.getId());
            item.put("profileId", row.getProfileId());
            item.put("projectId", row.getProjectId());
            item.put("directory", row.getDirectory());
            item.put("direction", row.getDirection());
            item.put("version", row.getVersion());
            item.put("commit", row.getRemoteCommit());
            item.put("branch", row.getRemoteBranch());
            result.add(item);
        }
        return result;
    }

    /**
     * @param collection 集合UUID
     * @param release 当前完整发布版本
     * @param revision 当前GitLab配置版本
     * @return 可回写配置；要求发布及证据动作和两项知识ACL
     * @throws ApiException 失权403/404、版本变化409
     */
    public GitLabBindingDO exportable(String collection, String release, int revision) {
        AccountDO actor = actor(collection, "knowledge.publish");
        identity.require("knowledge.evidence.read");
        if (knowledge.allowed(actor.getTenantId(), actor.getId(), collection, "KNOWLEDGE") != 1
                || knowledge.allowed(actor.getTenantId(), actor.getId(), collection, "EVIDENCE")
                        != 1) throw new ApiException(404, "NOT_FOUND", "知识或证据不可访问");
        if (release == null
                || release.isEmpty()
                || !release.equals(
                        knowledge.collection(actor.getTenantId(), collection).getActiveReleaseId()))
            throw new ApiException(409, "RELEASE_CHANGED", "发布版本已变化，请刷新后重试");
        return binding(collection, revision, "knowledge.publish");
    }

    /**
     * @param row 成功传输回执，可信身份字段由协调服务设置
     * @param action 导入或发布动作
     * @throws ApiException 提交前配置或身份变化；审计和回执同短事务提交
     */
    @Transactional
    public void receipt(GitLabTransferDO row, String action) {
        AccountDO actor = actor(row.getCollectionId(), action);
        binding(row.getCollectionId(), row.getBindingRevision(), action);
        if (!actor.getId().equals(row.getActorId())
                || !actor.getTenantId().equals(row.getTenantId()))
            throw new ApiException(403, "FORBIDDEN", "传输身份已变化");
        mapper.receipt(row);
        audit.audit(
                actor.getTenantId(),
                actor.getId(),
                "GITLAB_" + row.getDirection(),
                row.getCollectionId());
    }

    /**
     * @return 固定并发错误，无配置秘密
     */
    private ApiException changed() {
        return new ApiException(409, "GITLAB_BINDING_CHANGED", "GitLab关联已变化，请刷新并重新预览");
    }
}
