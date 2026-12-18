package com.code2knowledge.incremental.service;

import com.code2knowledge.candidate.service.CandidateAccessService;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.incremental.mapper.IncrementalMapper;
import com.code2knowledge.knowledge.mapper.*;
import com.code2knowledge.knowledge.service.KnowledgePackageService;
import com.code2knowledge.review.service.ReviewService;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 按受派审核或本人候选授权比较业务文件，原包证据不进入差异。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class DifferenceService {
    /** 当前身份。 */
    private final IdentityService identity;

    /** 授权校验。 */
    private final KnowledgeMapper knowledge;

    /** 固定历史包。 */
    private final KnowledgeSnapshotMapper snapshots;

    /** 业务投影。 */
    private final KnowledgePackageService files;

    /** 关联上下文。 */
    private final IncrementalMapper jobs;

    /** 当前候选授权。 */
    private final CandidateAccessService candidates;

    /** 审核范围。 */
    private final ReviewService reviews;

    /**
     * @param id 候选
     * @param review 可选审核
     * @return 双重授权通过的文件变化
     * @throws Exception 不可读、失权或损坏则拒绝
     */
    public Map<String, Object> diff(String id, String review) throws Exception {
        var candidate = review.isEmpty() ? candidates.readable(id) : reviews.readable(review);
        if (!id.equals(candidate.getId())) throw new ApiException(404, "NOT_FOUND", "候选不可见");
        var row = jobs.task(candidate.getTaskId());
        if (row == null) return Map.of("mode", "FULL", "packageId", "", "changes", List.of());
        var actor = identity.require("knowledge.read");
        if (knowledge.allowed(
                        actor.getTenantId(), actor.getId(), row.getCollectionId(), "KNOWLEDGE")
                != 1) throw new ApiException(403, "FORBIDDEN", "缺少历史知识授权");
        var before =
                files.publishedFiles(
                        snapshots.publishedCandidate(row.getOriginReleaseId(), row.getPackageId()));
        var after = files.publishedFiles(candidate);
        var paths = new TreeSet<>(before.keySet());
        paths.addAll(after.keySet());
        var changes = new ArrayList<Map<String, String>>();
        for (String path : paths)
            if (!Objects.equals(before.get(path), after.get(path)))
                changes.add(
                        Map.of(
                                "path",
                                path,
                                "action",
                                !before.containsKey(path)
                                        ? "ADD"
                                        : !after.containsKey(path) ? "DELETE" : "UPDATE",
                                "before",
                                before.getOrDefault(path, ""),
                                "after",
                                after.getOrDefault(path, "")));
        if (review.isEmpty()) candidates.readable(id);
        else reviews.readable(review);
        identity.require("knowledge.read");
        if (knowledge.allowed(
                        actor.getTenantId(), actor.getId(), row.getCollectionId(), "KNOWLEDGE")
                != 1) throw new ApiException(403, "FORBIDDEN", "知识授权已变化");
        return Map.of("mode", row.getMode(), "packageId", row.getPackageId(), "changes", changes);
    }
}
