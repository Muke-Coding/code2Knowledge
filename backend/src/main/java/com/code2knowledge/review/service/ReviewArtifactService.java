package com.code2knowledge.review.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.service.CandidateContentService;
import com.code2knowledge.candidate.service.CandidateObjectStore;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.review.domain.entity.ReviewArtifactDO;
import com.code2knowledge.review.mapper.ReviewArtifactMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.security.MessageDigest;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 审核副本生成器；IO必须在事务外，原包只读，调用方在落库前重查授权，失败不得覆盖原对象或既有副本。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class ReviewArtifactService {
    /** 原包读取逐项验证摘要，不接受模型自报正文。 */
    private final CandidateContentService contents;

    /** 原包和审核副本共用私有对象端口，使用不同UUID。 */
    private final CandidateObjectStore objects;

    /** 清单深拷贝和规范编码，不修改原候选记录。 */
    private final ObjectMapper json;

    /** 固定共享内核变换和复验；不依赖Java另行实现JS内容指纹。 */
    private final com.code2knowledge.candidate.service.SkillValidationService validator;

    /** 企业限定的审核副本映射，不作为授权入口。 */
    private final ReviewArtifactMapper mapper;

    /**
     * @param candidate 已授权原始候选，不为空
     * @param review 已授权审核UUID，不为空
     * @return 固定审核副本引用；尚未显式生成返回原始引用，不在读取时生成或改写
     * @throws ApiException 副本与原始摘要不匹配时503
     */
    public CandidateDO reference(CandidateDO candidate, String review) {
        ReviewArtifactDO artifact = mapper.get(candidate.getTenantId(), review);
        return artifact == null ? candidate : reference(candidate, artifact);
    }

    /**
     * @param candidate 已授权原始候选，不为空
     * @param artifact 同企业同原包的不可变副本，不为空
     * @return 保留业务候选ID和原摘要、切换对象及清单的内部引用，不修改传入对象
     * @throws ApiException 副本绑定异常时503
     */
    public CandidateDO reference(CandidateDO candidate, ReviewArtifactDO artifact) {
        if (!candidate.getTenantId().equals(artifact.getTenantId())
                || !candidate.getId().equals(artifact.getCandidateId())
                || !candidate.getDigest().equals(artifact.getOriginalDigest()))
            throw new ApiException(503, "REVIEW_ARTIFACT_INVALID", "审核版本与原始产物不匹配");
        CandidateDO result = json.convertValue(candidate, CandidateDO.class);
        result.setReviewedObjectId(artifact.getObjectId());
        result.setArchiveSha256(artifact.getArchiveSha256());
        result.setArchiveBytes(artifact.getArchiveBytes());
        result.setReport(artifact.getReport());
        return result;
    }

    /**
     * @param candidate 当前已授权、摘要固定的原始候选，不为空
     * @param review 当前审核UUID，不为空
     * @param reviewer 当前受派审核人UUID，不为空
     * @param basis 本次整包确认意见，不为空
     * @return 已写入新对象但尚未落库的副本元数据；操作者由提交事务填写
     * @throws Exception 原包损坏、结构解析失败、超过既有单包契约或对象写入失败；不改变审核状态
     */
    public ReviewArtifactDO generate(
            CandidateDO candidate, String review, String reviewer, String basis) throws Exception {
        // 原候选对象摘要与逐资产摘要仍先校验，不能用审核过程掩盖原始数据损坏。
        JsonNode originalReport = json.readTree(candidate.getReport());
        Set<String> paths = new TreeSet<>();
        for (JsonNode asset : originalReport.path("assets"))
            if (!paths.add(asset.path("path").asText())) throw new IllegalArgumentException("重复资产");
        contents.readMany(candidate, paths);
        byte[] original = objects.get(candidate.getTenantId(), candidate.getId());
        if (!hash(original).equals(candidate.getArchiveSha256()))
            throw new ApiException(503, "REVIEW_ARTIFACT_INVALID", "原始产物完整性异常");
        byte[] archive = validator.review(original, reviewer, basis);
        JsonNode report = validator.validate(archive);
        if (originalReport.has("mode"))
            ((com.fasterxml.jackson.databind.node.ObjectNode) report)
                    .set("mode", originalReport.get("mode"));
        String digest = report.path("digest").asText();
        ReviewArtifactDO result = new ReviewArtifactDO();
        result.setReviewId(review);
        result.setTenantId(candidate.getTenantId());
        result.setCandidateId(candidate.getId());
        result.setOriginalDigest(candidate.getDigest());
        result.setObjectId(UUID.randomUUID().toString());
        result.setDigest(digest);
        result.setArchiveSha256(hash(archive));
        result.setArchiveBytes(archive.length);
        result.setReport(json.writeValueAsString(report));
        try {
            objects.put(result.getTenantId(), result.getObjectId(), archive);
        } catch (java.nio.file.FileAlreadyExistsException error) {
            throw error;
        } catch (Exception error) {
            discard(result);
            throw error;
        }
        return result;
    }

    /**
     * @param bytes 待摘要字节，不为空 @return 小写SHA256 @throws Exception JVM标准算法不可用
     */
    private String hash(byte[] bytes) throws Exception {
        StringBuilder result = new StringBuilder();
        for (byte value : MessageDigest.getInstance("SHA-256").digest(bytes))
            result.append(String.format("%02x", value & 255));
        return result.toString();
    }

    /**
     * @param artifact 本次尚未提交副本，不为空 @throws Exception 补偿失败；禁止对已提交副本调用
     */
    public void discard(ReviewArtifactDO artifact) throws Exception {
        objects.discard(artifact.getTenantId(), artifact.getObjectId());
    }
}
