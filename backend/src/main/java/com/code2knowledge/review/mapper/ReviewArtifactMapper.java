package com.code2knowledge.review.mapper;

import com.code2knowledge.review.domain.entity.ReviewArtifactDO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 审核副本SQL端口；调用方负责当前授权、企业写锁与原包摘要校验，不执行对象IO或恢复软删除对象。 */
@Mapper
public interface ReviewArtifactMapper {
    /**
     * @param tenant 当前企业UUID，不为空 @param review 已授权审核UUID，不为空 @return 不可变副本，无则null；不代表读取授权
     */
    ReviewArtifactDO get(@Param("tenant") String tenant, @Param("review") String review);

    /**
     * @param row 已完成对象写入并重新鉴权的副本，不为空；企业锁事务内与审核决定、审计一起提交，重复键拒绝覆盖
     */
    void insert(@Param("row") ReviewArtifactDO row);
}
