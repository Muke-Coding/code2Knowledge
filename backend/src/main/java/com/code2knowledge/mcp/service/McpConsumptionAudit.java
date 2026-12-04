package com.code2knowledge.mcp.service;

import com.code2knowledge.identity.mapper.IdentityMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** 独立消费审计；与只读查询事务分离，只记录身份、工具、集合及结果，禁止保存问题、命中正文和令牌。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class McpConsumptionAudit {
    /** 复用统一企业审计持久化，不新增消费数据副本。 */
    private final IdentityMapper mapper;

    /**
     * @param tenant 可信身份企业UUID
     * @param identity 独立消费身份UUID，不是令牌摘要
     * @param tool 固定注册工具名
     * @param collection 已通过范围校验的集合UUID
     * @param success 是否成功完成查询；独立提交，失败不会随业务异常回滚
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void record(
            String tenant, String identity, String tool, String collection, boolean success) {
        mapper.audit(tenant, identity, "mcp." + tool + (success ? ".ok" : ".failed"), collection);
    }
}
