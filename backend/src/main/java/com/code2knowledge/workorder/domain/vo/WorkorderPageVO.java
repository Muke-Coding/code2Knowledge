package com.code2knowledge.workorder.domain.vo;

import java.util.List;
import lombok.Value;

/** 本人工单固定20条分页；总数按企业和所有者过滤后计算。 */
@Value
public class WorkorderPageVO {
    /** 本页已授权工单，空页为空列表。 */
    List<WorkorderVO> items;

    /** 起始1的当前页码。 */
    int page;

    /** 当前本人匹配工单总数。 */
    long total;
}
