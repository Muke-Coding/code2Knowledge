package com.code2knowledge.source.domain.vo;

import java.util.List;
import lombok.Value;

/** 元数据批量登记结果；同定义重复导入复用UUID，不更改已有来源配置或授权。 */
@Value
public class SourceImportVO {
    /** 本次新建数量，条。 */
    int createdCount;

    /** 本次复用数量，条。 */
    int reusedCount;

    /** 输入顺序的稳定来源UUID，至多500项。 */
    List<String> sourceIds;
}
