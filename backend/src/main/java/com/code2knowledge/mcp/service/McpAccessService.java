package com.code2knowledge.mcp.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.knowledge.mapper.KnowledgeMapper;
import com.code2knowledge.mcp.domain.dto.McpEndpointCreateDTO;
import com.code2knowledge.mcp.domain.entity.McpEndpointDO;
import com.code2knowledge.mcp.domain.vo.*;
import com.code2knowledge.mcp.mapper.McpMapper;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** MCP治理与独立Bearer身份；写入持企业锁且同事务审计，随机令牌只返回一次，不继承创建者资源资格。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class McpAccessService {
    /** 已实现的只读工具，不包含证据读取。 */
    public static final List<String> TOOLS =
            Collections.unmodifiableList(
                    Arrays.asList(
                            "search_knowledge",
                            "get_knowledge",
                            "get_business_flow",
                            "trace_implementation"));

    /** 当前管理会话动作，不用于工具消费身份。 */
    private final IdentityService identity;

    /** 令牌摘要与显式范围。 */
    private final McpMapper mapper;

    /** 同企业集合校验。 */
    private final KnowledgeMapper knowledge;

    /** 与凭证变化同事务审计，不记录原始令牌。 */
    private final IdentityMapper audit;

    /** 工具白名单序列化。 */
    private final ObjectMapper json;

    /**
     * @param page 起始1页码
     * @return 同企业20条接入元数据
     * @throws ApiException 无管理动作403或非法页码400
     */
    @Transactional(readOnly = true)
    public List<McpEndpointVO> list(int page) {
        AccountDO actor = identity.require("knowledge.mcp.manage");
        if (page < 1 || page > 100000) throw new ApiException(400, "INVALID_PAGE", "页码超出范围");
        List<McpEndpointVO> result = new ArrayList<>();
        for (McpEndpointDO row : mapper.list(actor.getTenantId(), (page - 1) * 20))
            result.add(view(row));
        return result;
    }

    /**
     * @param input 名称和明确的集合/工具范围
     * @return 一次性凭证，不可再次获取
     * @throws ApiException 无动作403、集合404或非法参数400；创建、范围和审计原子
     */
    @Transactional
    public McpCredentialVO create(McpEndpointCreateDTO input) {
        AccountDO actor = identity.require("knowledge.mcp.manage");
        if (input == null
                || input.getCollectionIds() == null
                || input.getTools() == null
                || input.getCollectionIds().isEmpty()
                || input.getCollectionIds().size() > 32
                || input.getTools().isEmpty()
                || input.getTools().size() > 4
                || !TOOLS.containsAll(input.getTools())
                || new HashSet<>(input.getCollectionIds()).size() != input.getCollectionIds().size()
                || new HashSet<>(input.getTools()).size() != input.getTools().size())
            throw new ApiException(400, "INVALID_MCP_SCOPE", "请明确选择1至32个集合及只读工具，不能重复");
        for (String id : input.getCollectionIds())
            if (knowledge.collection(actor.getTenantId(), id) == null)
                throw new ApiException(404, "NOT_FOUND", "知识集合不存在");
        McpEndpointDO row = new McpEndpointDO();
        row.setId(UUID.randomUUID().toString());
        row.setTenantId(actor.getTenantId());
        row.setName(IdentityService.text(input.getName(), 120, "接入名称"));
        String token = token();
        row.setTokenHash(hash(token));
        try {
            row.setTools(json.writeValueAsString(input.getTools()));
        } catch (Exception error) {
            throw new IllegalStateException("工具范围序列化失败");
        }
        mapper.create(row);
        for (String id : input.getCollectionIds())
            mapper.scope(actor.getTenantId(), row.getId(), id);
        audit.audit(actor.getTenantId(), actor.getId(), "mcp.created", row.getId());
        return new McpCredentialVO(row.getId(), token, 0);
    }

    /**
     * @param id 接入UUID
     * @param revision 当前版本
     * @param enabled true轮换、false永久撤销
     * @return 轮换时一次性新凭证，撤销时令牌空串
     * @throws ApiException 无动作403、对象404、控制版本409；旧令牌立即失效
     */
    @Transactional
    public McpCredentialVO change(String id, int revision, boolean enabled) {
        AccountDO actor = identity.require("knowledge.mcp.manage");
        McpEndpointDO row = mapper.one(actor.getTenantId(), id);
        if (row == null) throw new ApiException(404, "NOT_FOUND", "MCP接入不存在");
        String value = enabled ? token() : "";
        if (mapper.change(
                        actor.getTenantId(),
                        id,
                        revision,
                        enabled ? hash(value) : row.getTokenHash(),
                        enabled)
                != 1) throw new ApiException(409, "MCP_CHANGED", "接入已变化或撤销，请刷新");
        audit.audit(
                actor.getTenantId(), actor.getId(), enabled ? "mcp.rotated" : "mcp.revoked", id);
        return new McpCredentialVO(id, value, revision + 1);
    }

    /**
     * 逻辑删除接入；与审计同事务，以控制版本防止删除覆盖并发轮换，不提供恢复或事件投递。
     *
     * @param id 接入UUID，不为空
     * @param revision 页面读取的控制版本
     * @throws ApiException 无独立删除动作403、跨企业或已删除404、版本冲突409
     */
    @Transactional
    public void delete(String id, int revision) {
        AccountDO actor = identity.require("knowledge.mcp.delete");
        if (mapper.one(actor.getTenantId(), id) == null)
            throw new ApiException(404, "NOT_FOUND", "MCP接入不存在");
        if (mapper.delete(actor.getTenantId(), id, revision) != 1)
            throw new ApiException(409, "MCP_CHANGED", "接入已变化，请刷新后重试");
        audit.audit(actor.getTenantId(), actor.getId(), "mcp.deleted", id);
    }

    /**
     * @param hash 已规范化SHA256，空值视为无效
     * @return 当前未过期身份
     * @throws ApiException 无效或撤销401；每请求及每工具调用均重查
     */
    @Transactional(readOnly = true)
    public McpEndpointDO authenticate(String hash) {
        McpEndpointDO row = hash == null ? null : mapper.authenticate(hash);
        if (row == null) throw new ApiException(401, "MCP_UNAUTHENTICATED", "MCP凭证无效或已到期");
        return row;
    }

    /**
     * @param row 当前有效接入
     * @param collection 请求集合
     * @param tool 请求工具
     * @throws ApiException 超出范围404或工具403；不映射为成员或管理员
     */
    public void requireScope(McpEndpointDO row, String collection, String tool) {
        if (!tools(row).contains(tool))
            throw new ApiException(403, "MCP_TOOL_FORBIDDEN", "该接入未授权此工具");
        if (!mapper.collections(row.getTenantId(), row.getId()).contains(collection))
            throw new ApiException(404, "NOT_FOUND", "知识集合不存在或不可访问");
    }

    /**
     * @param row 当前认证的MCP接入
     * @param tool 请求工具
     * @return 当前凭证的显式集合范围，不继承创建者权限
     * @throws ApiException 未授权工具403
     */
    public List<String> scopes(McpEndpointDO row, String tool) {
        if (!tools(row).contains(tool))
            throw new ApiException(403, "MCP_TOOL_FORBIDDEN", "该接入未授权此工具");
        return mapper.collections(row.getTenantId(), row.getId());
    }

    /**
     * @param row 内部接入
     * @return 不包含摘要的管理元数据
     */
    private McpEndpointVO view(McpEndpointDO row) {
        return new McpEndpointVO(
                row.getId(),
                row.getName(),
                mapper.collections(row.getTenantId(), row.getId()),
                tools(row),
                row.isEnabled(),
                row.getRevision(),
                row.getExpiresAt());
    }

    /**
     * @param row 数据库接入
     * @return 固定白名单，损坏时失败关闭
     * @throws IllegalStateException 数据库存储格式损坏
     */
    private List<String> tools(McpEndpointDO row) {
        try {
            return json.readValue(
                    row.getTools(),
                    json.getTypeFactory().constructCollectionType(List.class, String.class));
        } catch (Exception error) {
            throw new IllegalStateException("接入工具范围不可用");
        }
    }

    /**
     * @return CSPRNG产生的256位随机令牌，不记录日志
     */
    private String token() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return "c2k_mcp_" + Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /**
     * @param token 高熵原始令牌，不为空
     * @return SHA256小写摘要，仅内部传递
     * @throws IllegalStateException 标准算法不可用
     */
    public static String hash(String token) {
        try {
            StringBuilder result = new StringBuilder();
            for (byte item :
                    MessageDigest.getInstance("SHA-256")
                            .digest(token.getBytes(StandardCharsets.UTF_8)))
                result.append(String.format("%02x", item & 255));
            return result.toString();
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA256不可用");
        }
    }
}
