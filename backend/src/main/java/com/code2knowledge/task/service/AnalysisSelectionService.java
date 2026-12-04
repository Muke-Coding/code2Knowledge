package com.code2knowledge.task.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.source.domain.vo.SourceVO;
import com.code2knowledge.source.service.SourceLocatorValidator;
import com.code2knowledge.task.domain.dto.AnalysisSourceDTO;
import com.code2knowledge.task.domain.vo.AnalysisSourceVO;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 已授权来源的本次分支/范围规范化；供就绪检查和正式任务共用，不改变来源默认或扩大本机许可。 */
@Service
@Profile("platform")
public class AnalysisSelectionService {
    /**
     * @param reference 用户明确选项
     * @param source 服务已授权的当前来源
     * @return 固定类型、版本、分支和路径快照
     * @throws ApiException 分支或路径不合法400；资料不能附带代码选项
     */
    public AnalysisSourceVO select(AnalysisSourceDTO reference, SourceVO source) {
        boolean code = "REPOSITORY".equals(source.getKind());
        String branch = reference.getBranch();
        List<String> paths =
                reference.getPaths() == null
                        ? new ArrayList<>()
                        : new ArrayList<>(reference.getPaths());
        if (!code && ((branch != null && !branch.isEmpty()) || !paths.isEmpty())) invalid();
        if (paths.size() > 32 || new HashSet<>(paths).size() != paths.size()) invalid();
        for (String path : paths)
            if (path == null
                    || path.isEmpty()
                    || path.length() > 500
                    || path.startsWith("/")
                    || path.endsWith("/")
                    || (path.indexOf('\\') >= 0
                            || path.indexOf('*') >= 0
                            || path.indexOf('?') >= 0
                            || path.indexOf('[') >= 0
                            || path.indexOf(']') >= 0
                            || path.chars().anyMatch(value -> value < 32))
                    || Arrays.asList(path.split("/", -1)).stream()
                            .anyMatch(
                                    part ->
                                            part.isEmpty()
                                                    || part.equals(".")
                                                    || part.equals(".."))) invalid();
        Collections.sort(paths);
        branch =
                code
                        ? SourceLocatorValidator.branch(
                                branch == null || branch.isEmpty() ? source.getBranch() : branch)
                        : "";
        return new AnalysisSourceVO(
                source.getId(),
                source.getRevision(),
                reference.getAlias(),
                source.getKind(),
                branch,
                reference.getDirectorySelectionId() == null
                                || reference.getDirectorySelectionId().isEmpty()
                        ? source.getLocator()
                        : "",
                paths,
                reference.getDirectorySelectionId() == null
                        ? ""
                        : reference.getDirectorySelectionId());
    }

    /**
     * @throws ApiException 仓库内范围或资料选项不合法400，不回显原输入
     */
    private void invalid() {
        throw new ApiException(400, "INVALID_SOURCE_SCOPE", "请选择合法分支及最多32个仓库内相对路径；资料不填写代码选项");
    }
}
