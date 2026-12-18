package com.code2knowledge.knowledge.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.domain.dto.*;
import com.code2knowledge.knowledge.domain.entity.*;
import com.code2knowledge.knowledge.domain.vo.*;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 集合归属、元数据和独立阅读权限校验。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
class KnowledgeAccessService {
    /** 当前启用会话与动作，写事务持企业锁。 */
    private final IdentityService identity;

    /** 版本、ACL及知识投影持久化。 */
    private final KnowledgeMapper mapper;

    /**
     * @param actor 当前启用成员
     * @param id 集合UUID
     * @return 同企业元数据
     * @throws ApiException 无同企业集合404
     */
    KnowledgeCollectionVO collection(AccountDO actor, String id) {
        KnowledgeCollectionVO row = mapper.collection(actor.getTenantId(), id);
        if (row == null) throw new ApiException(404, "NOT_FOUND", "知识集合不存在或不可访问");
        return row;
    }

    /**
     * @param actor 当前成员
     * @param id 集合UUID
     * @param capability 独立资源能力
     * @return 已授权集合快照
     * @throws ApiException 无授权404，不泄露集合存在性
     */
    KnowledgeCollectionVO readable(AccountDO actor, String id, String capability) {
        KnowledgeCollectionVO row = collection(actor, id);
        if (mapper.allowed(actor.getTenantId(), actor.getId(), id, capability) != 1)
            throw new ApiException(404, "NOT_FOUND", "知识集合不存在或不可访问");
        return row;
    }

    /**
     * @param actor 当前成员
     * @param id 集合UUID
     * @throws ApiException 无管理动作且无知识阅读范围404；仅元数据门禁
     */
    void metadata(AccountDO actor, String id) {
        List<String> permissions = identity.permissions(actor);
        if (permissions.contains("knowledge.publish") || permissions.contains("knowledge.grant"))
            collection(actor, id);
        else readable(actor, id, "KNOWLEDGE");
    }
}
