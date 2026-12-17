package com.code2knowledge.review.domain.dto;

import lombok.Data;

/** 审核决定请求；整包确认生成独立副本，原候选保留，不提升代码核验状态。 */
@Data
public class DecideReviewDTO {
    /** 当前审核版本，拒绝并发覆盖。 */
    private Integer revision;

    /** CONFIRMED确认本包全部业务条目并生成审核副本，或REJECTED驳回，不接受其他状态。 */
    private String decision;

    /** 审核意见1至2000字符，确认和驳回均需说明依据。 */
    private String comment;
}
