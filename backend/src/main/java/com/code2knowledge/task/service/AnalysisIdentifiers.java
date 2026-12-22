package com.code2knowledge.task.service;

import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import com.code2knowledge.task.domain.dto.AnalysisSourceDTO;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/** 统一工单内部标识；合法值保留，缺失或模型生成的非法值以稳定UUID派生，绝不改变业务范围或来源授权。 */
public final class AnalysisIdentifiers {
    private AnalysisIdentifiers() {}

    /**
     * @param input 草稿或待执行定义；空值交由业务校验拒绝
     * @param workorderId 稳定工单标识，同一草稿保存与执行必须一致
     * @return 原定义；仅原地修复产品、业务域及来源别名，不补选仓库、资料或设备
     */
    public static AnalysisCreateDTO normalize(AnalysisCreateDTO input, String workorderId) {
        if (input == null) return null;
        if (!knowledgeSlug(input.getProduct()))
            input.setProduct(
                    identifier(
                            "system",
                            input.getSystemId() == null ? workorderId : input.getSystemId()));
        if (!knowledgeSlug(input.getDomain()))
            input.setDomain(identifier("workorder", workorderId));
        if (input.getSources() == null) return input;
        Set<String> used = new HashSet<>();
        // 先保留合法别名；修复值不能挤占后续来源已经使用的合法标识。
        for (AnalysisSourceDTO source : input.getSources())
            if (source != null && alias(source.getAlias())) used.add(source.getAlias());
        Set<String> retained = new HashSet<>();
        for (AnalysisSourceDTO source : input.getSources()) {
            if (source == null) continue;
            if (alias(source.getAlias()) && retained.add(source.getAlias())) continue;
            String base = identifier("source", source.getSourceId());
            String next = base;
            int suffix = 1;
            while (!used.add(next)) next = base + "-" + suffix++;
            source.setAlias(next);
            retained.add(next);
        }
        return input;
    }

    private static boolean knowledgeSlug(String value) {
        return value != null && value.length() <= 80 && value.matches("[a-z0-9]+(?:-[a-z0-9]+)*");
    }

    private static boolean alias(String value) {
        return value != null && value.matches("[a-z0-9][a-z0-9_-]{0,79}");
    }

    private static String identifier(String prefix, String value) {
        return prefix
                + "-"
                + UUID.nameUUIDFromBytes(String.valueOf(value).getBytes(StandardCharsets.UTF_8));
    }
}
