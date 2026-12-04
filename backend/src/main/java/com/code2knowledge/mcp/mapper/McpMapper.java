package com.code2knowledge.mcp.mapper;

import com.code2knowledge.mcp.domain.entity.McpEndpointDO;
import java.util.List;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

/** 独立消费身份存储端口；服务持企业锁控制轮换与撤销，SQL仅XML，不接触浏览器会话。 */
@Mapper
public interface McpMapper {
    /**
     * @param tenant 可信企业
     * @param offset 起始行，条
     * @return 最近20条接入元数据，内部摘要不可直接响应
     */
    List<McpEndpointDO> list(@Param("tenant") String tenant, @Param("offset") int offset);

    /**
     * @param tenant 可信企业
     * @param id 接入UUID
     * @return 同企业接入，不存在为null
     */
    McpEndpointDO one(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @param hash 随机令牌摘要
     * @return 当前启用且未过期接入，无效为null，每次工具调用重查
     */
    McpEndpointDO authenticate(@Param("hash") String hash);

    /**
     * @param row 新接入和摘要，服务已验证集合；与范围和审计同事务插入
     */
    void create(@Param("row") McpEndpointDO row);

    /**
     * @param tenant 可信企业
     * @param id 接入UUID
     * @param collection 同企业集合UUID；仅创建时同事务加入明确范围
     */
    void scope(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("collection") String collection);

    /**
     * @param tenant 可信企业
     * @param id 接入UUID
     * @return 精确集合UUID白名单，不加载正文
     */
    List<String> collections(@Param("tenant") String tenant, @Param("id") String id);

    /**
     * @param tenant 可信企业
     * @param id 接入UUID
     * @param revision 当前控制版本
     * @param hash 新摘要，撤销时保持旧摘要
     * @param enabled 是否启用
     * @return 1更新，0版本冲突或不存在；轮换重新设90天有效期
     */
    int change(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("revision") int revision,
            @Param("hash") String hash,
            @Param("enabled") boolean enabled);

    /**
     * @param tenant 可信企业UUID，不为空
     * @param id 接入UUID，不为空
     * @param revision 当前控制版本，允许已撤销对象
     * @return 1表示墓碑已写入，0表示对象不存在、已删除或版本冲突；由服务事务同时记录审计
     */
    int delete(
            @Param("tenant") String tenant,
            @Param("id") String id,
            @Param("revision") int revision);
}
