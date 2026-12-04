package com.code2knowledge.common.service;

import com.code2knowledge.common.exception.ApiException;

/** 跨领域列表检索参数约束；只规范化关键词，不定义业务匹配字段、权限或数据库查询。 */
public final class SearchKeywords {
    /** 列表检索最多接受120个Java字符；限制请求体积，不作为SQL转义规则。 */
    public static final int MAX_LENGTH = 120;

    /** 工具类禁止实例化，列表服务通过静态方法复用参数规则。 */
    private SearchKeywords() {}

    /**
     * @param keyword 原始查询词，null或空白表示不筛选
     * @return 去除首尾空白的关键词；不筛选返回空串，不返回null
     * @throws ApiException 原始关键词超过120字符时返回400，不能截断后误导查询
     */
    public static String normalize(String keyword) {
        if (keyword != null && keyword.length() > MAX_LENGTH)
            throw new ApiException(400, "INVALID_INPUT", "搜索关键词最多120字符");
        return keyword == null ? "" : keyword.trim();
    }
}
