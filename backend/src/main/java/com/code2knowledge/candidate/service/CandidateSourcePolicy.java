package com.code2knowledge.candidate.service;

import com.code2knowledge.candidate.domain.dto.CandidateSourceDTO;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.runtime.domain.entity.DeviceDO;
import com.code2knowledge.source.domain.vo.SourceVO;
import com.code2knowledge.source.mapper.SourceMapper;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 校验候选来源、执行绑定与报告一致性。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
class CandidateSourcePolicy {
    /** 当前来源配置与逐项授权。 */
    private final SourceMapper sources;

    /** 逆向租约与全部固定来源门禁，不执行IO。 */
    private final com.code2knowledge.task.service.TaskSourceService taskSources;

    /** 逆向来源定义，用于防止包丢失某个任务来源。 */
    private final com.code2knowledge.task.mapper.AnalysisMapper analyses;

    /**
     * @param actor 锁后当前主体
     * @param bindings 所有来源映射，不为空
     * @throws ApiException 任一范围/版本不符404
     */
    void authorize(AccountDO actor, List<CandidateSourceDTO> bindings) {
        Set<String> names = new HashSet<>(), codeIds = new HashSet<>();
        Map<String, String> revisions = new HashMap<>();
        for (CandidateSourceDTO binding : bindings) {
            if (binding == null
                    || binding.getRepository() == null
                    || !binding.getRepository().matches("[A-Za-z0-9][A-Za-z0-9_.-]{0,199}")
                    || binding.getCommit() == null
                    || binding.getKind() == null
                    || binding.getPath() == null
                    || !names.add(binding.getKind() + ":" + binding.getRepository())) invalid();
            boolean code = "code".equals(binding.getKind());
            if (!(code || "document".equals(binding.getKind()))
                    || (code
                            ? !binding.getCommit().matches("(?:[a-f0-9]{40}|[a-f0-9]{64})")
                                    || !binding.getPath().isEmpty()
                                    || !codeIds.add(binding.getSourceId())
                            : !binding.getCommit().matches("[a-f0-9]{64}")
                                    || !relative(binding.getPath()))) invalid();
            String version = binding.getRevision() + ":" + binding.getKind();
            String old = revisions.put(binding.getSourceId(), version);
            if (old != null && !old.equals(version)) invalid();
            SourceVO source =
                    sources.visible(
                            actor.getTenantId(), binding.getSourceId(), actor.getId(), false, true);
            if (source == null
                    || !(code ? "REPOSITORY" : "DOCUMENT").equals(source.getKind())
                    || binding.getRevision() == null
                    || binding.getRevision() != source.getRevision()) missing();
        }
    }

    /**
     * @param path 原资料根内路径
     * @return 是否有界且无路径穿越；不将其作为平台本机文件路径
     */
    boolean relative(String path) {
        if (path == null
                || path.isEmpty()
                || path.length() > 512
                || path.startsWith("/")
                || path.contains("\\")
                || path.matches(".*[\\x00-\\x1f].*")) return false;
        for (String part : path.split("/", -1))
            if (part.isEmpty() || part.equals(".") || part.equals("..")) return false;
        return true;
    }

    /**
     * @param device 锁后设备
     * @param receipt 当前租约
     * @param bindings 所有材料绑定
     * @throws ApiException 包未覆盖全部任务来源或别名不符422/租约失效409
     */
    void execution(
            DeviceDO device,
            com.code2knowledge.task.domain.dto.ExecutionReceiptDTO receipt,
            List<CandidateSourceDTO> bindings) {
        taskSources.execution(device, receipt);
        Set<String> expected = new HashSet<>(), actual = new HashSet<>();
        for (com.code2knowledge.task.domain.vo.AnalysisSourceVO source :
                analyses.sources(receipt.getTaskId())) {
            expected.add(source.getSourceId());
            boolean found = false;
            for (CandidateSourceDTO binding : bindings)
                if (source.getSourceId().equals(binding.getSourceId())) {
                    if (source.getRevision() != binding.getRevision()
                            || !("REPOSITORY".equals(source.getKind())
                                    ? "code".equals(binding.getKind())
                                            && source.getAlias().equals(binding.getRepository())
                                    : "document".equals(binding.getKind())
                                            && binding.getRepository()
                                                    .startsWith(source.getAlias() + "-")
                                            // 设备选择目录后定位为空，目录内相对路径由许可清单和上传绑定校验；旧定位仍要求前缀匹配。
                                            && (source.getLocator().isEmpty()
                                                    || binding.getPath().equals(source.getLocator())
                                                    || binding.getPath()
                                                            .startsWith(
                                                                    source.getLocator() + "/"))))
                        throw new ApiException(422, "SOURCE_MISMATCH", "产物未对应固定任务来源");
                    found = true;
                    actual.add(binding.getSourceId());
                }
            if (!found) throw new ApiException(422, "SOURCE_MISMATCH", "产物缺少任务来源");
        }
        if (!expected.equals(actual)
                || bindings.stream().anyMatch(value -> !expected.contains(value.getSourceId())))
            throw new ApiException(422, "SOURCE_MISMATCH", "产物存在任务外来源");
    }

    /**
     * @param report 服务端重新解析清单
     * @param bindings 显式映射
     * @throws ApiException 包内任意资料/仓库未完整覆盖则422
     */
    void checkSources(JsonNode report, List<CandidateSourceDTO> bindings) {
        Map<String, String> expected = new TreeMap<>();
        for (CandidateSourceDTO source : bindings)
            expected.put(
                    source.getKind() + ":" + source.getRepository(),
                    source.getCommit() + ":" + source.getPath());
        boolean found = false;
        for (JsonNode asset : report.path("assets")) {
            JsonNode meta = asset.path("meta");
            if (!meta.has("sources")) continue;
            Map<String, String> actual = new TreeMap<>();
            for (JsonNode source : meta.path("sources")) {
                String key, version;
                if ("code".equals(source.path("kind").asText())
                        && "clean".equals(source.path("worktree_status").asText())) {
                    key = "code:" + source.path("repository").asText();
                    version = source.path("commit").asText() + ":";
                } else if ("document".equals(source.path("kind").asText())) {
                    key = "document:" + source.path("document_id").asText();
                    version = source.path("sha256").asText() + ":" + source.path("path").asText();
                } else {
                    invalid();
                    return;
                }
                if (actual.put(key, version) != null) invalid();
            }
            if (!actual.equals(expected))
                throw new ApiException(422, "SOURCE_MISMATCH", "包内全部来源必须与当前逐项授权映射一致");
            found = true;
        }
        if (!found) invalid();
    }

    /**
     * @param left 历史绑定
     * @param right 新绑定
     * @return 顺序无关的完整来源配置是否相同
     */
    boolean sameSources(List<CandidateSourceDTO> left, List<CandidateSourceDTO> right) {
        if (left.size() != right.size()) return false;
        Map<String, String> values = new HashMap<>();
        for (CandidateSourceDTO item : left)
            values.put(
                    item.getKind() + ":" + item.getRepository(),
                    item.getSourceId()
                            + ":"
                            + item.getRevision()
                            + ":"
                            + item.getCommit()
                            + ":"
                            + item.getPath());
        for (CandidateSourceDTO item : right)
            if (!Objects.equals(
                    values.get(item.getKind() + ":" + item.getRepository()),
                    item.getSourceId()
                            + ":"
                            + item.getRevision()
                            + ":"
                            + item.getCommit()
                            + ":"
                            + item.getPath())) return false;
        return true;
    }

    /**
     * @throws ApiException 隐藏对象404
     */
    void missing() {
        throw new ApiException(404, "NOT_FOUND", "候选或来源不存在，或当前无权读取");
    }

    /**
     * @throws ApiException 固定400，无原始请求回显
     */
    void invalid() {
        throw new ApiException(400, "INVALID_IMPORT", "导入参数不合法；只接收全部来源当前已授权且具有明确版本的知识包");
    }
}
