package com.code2knowledge.gitlab.mapper;

import com.code2knowledge.gitlab.domain.entity.GitLabBindingDO;
import com.code2knowledge.gitlab.domain.entity.GitLabTransferDO;
import java.util.List;
import org.apache.ibatis.annotations.*;

/** GitLab关联及传输追溯端口；SQL仅在XML，写入在企业锁短事务内，不持锁等待网络。 */
@Mapper
public interface GitLabMapper {
    /**
     * @param tenant 可信企业UUID
     * @param collection 已授权集合UUID
     * @return 关联或null，不读取密钥
     */
    GitLabBindingDO binding(@Param("tenant") String tenant, @Param("collection") String collection);

    /**
     * @param row 当前版本新配置；调用者已持企业锁，版本在服务校验，不自动恢复删除集合
     */
    void save(@Param("row") GitLabBindingDO row);

    /**
     * @param tenant 当前企业
     * @param collection 已授权集合
     * @param revision 已确认配置版本
     * @return 删除条数；不删除传输历史
     */
    int delete(
            @Param("tenant") String tenant,
            @Param("collection") String collection,
            @Param("revision") int revision);

    /**
     * @param row 已确认远端结果；同ID幂等插入，不覆盖已有追溯
     */
    void receipt(@Param("row") GitLabTransferDO row);

    /**
     * @param tenant 当前企业
     * @param collection 已授权集合
     * @return 最近20条成功传输，不包含候选正文
     */
    List<GitLabTransferDO> history(
            @Param("tenant") String tenant, @Param("collection") String collection);
}
