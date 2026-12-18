package com.code2knowledge.identity.service;

import com.code2knowledge.authorization.constant.PermissionCodes;
import com.code2knowledge.authorization.mapper.AuthorizationMapper;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.dto.*;
import com.code2knowledge.identity.domain.entity.*;
import com.code2knowledge.identity.domain.vo.*;
import com.code2knowledge.identity.mapper.IdentityMapper;
import com.code2knowledge.identity.security.LocalPrincipal;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** 身份与成员应用服务；企业取自当前认证身份，不信任请求tenant字段。 创建、禁用及审计同事务；成员逻辑删除失效身份，保留历史；无删除恢复、消息投递和跨节点会话恢复。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class IdentityService {
    /** 源目录生成当前授权导航，不产生额外资源权限。 */
    private final com.code2knowledge.authorization.service.PermissionCatalogService
            permissionCatalog;

    /** 唯一身份持久化入口，业务SQL由XML维护。 */
    private final IdentityMapper mapper;

    /** 当前RBAC事实读取与企业写事务互斥，不使用会话快照授权。 */
    private final AuthorizationMapper authorization;

    /** 主部门写入入口，与账户和角色同事务，企业锁下校验当前部门树。 */
    private final com.code2knowledge.organization.mapper.OrganizationMapper organization;

    /** 密码单向编码组件，不存储或返回明文。 */
    private final PasswordEncoder passwords;

    /** 企业认证配置，未启用时不允许切换身份。 */
    private final EnterpriseDirectory directory;

    /**
     * @param actor 当前管理者 @param uid 工号字符串 @throws ApiException 非初始管理员、目录未配置或格式错误
     */
    private void checkUid(AccountDO actor, String uid) {
        if (!"ADMIN".equals(actor.getRole()))
            throw new ApiException(403, "FORBIDDEN", "仅初始管理员可以配置企业身份");
        if (uid == null || !uid.matches("[0-9]{3,32}"))
            throw new ApiException(400, "INVALID_UID", "工号须为3至32位数字");
        directory.requireConfigured();
    }

    /**
     * 企业锁下首次绑定，保留部门、授权及设备；与审计同事务，不允许覆盖。
     *
     * @param id 目标普通成员标识 @param uid 企业工号 @throws ApiException 身份无效、工号冲突或目标不可绑定
     */
    @Transactional
    public void bind(String id, String uid) {
        AccountDO actor = require(PermissionCodes.MEMBER_STATUS);
        checkUid(actor, uid);
        AccountDO target = mapper.lockById(id);
        if (target == null || !actor.getTenantId().equals(target.getTenantId()))
            throw new ApiException(404, "NOT_FOUND", "成员不存在");
        if (mapper.occupied(uid, id) || mapper.bind(id, uid) != 1)
            throw new ApiException(409, "BIND_CONFLICT", "工号已占用或成员不可绑定");
        mapper.audit(actor.getTenantId(), actor.getId(), "member.ldap_bound", id);
    }

    /**
     * 每次业务请求重新读取身份，确保禁用及重新启用后旧会话均失效。
     *
     * @return 当前有效账户，只在服务内部使用，不返回null
     * @throws ApiException 匿名、身份已删除或禁用时返回401
     */
    public AccountDO current() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof LocalPrincipal))
            throw new ApiException(401, "UNAUTHENTICATED", "请重新登录");
        AccountDO account = mapper.findByUsername(authentication.getName());
        if (account == null
                || !account.isEnabled()
                || !java.util.Objects.equals(
                        account.getLdapUid(),
                        ((LocalPrincipal) authentication.getPrincipal()).getLdapUid())
                || account.getAuthVersion()
                        != ((LocalPrincipal) authentication.getPrincipal()).getAuthVersion())
            throw new ApiException(401, "UNAUTHENTICATED", "请重新登录");
        return account;
    }

    /**
     * 校验一个或多个允许动作；写事务先锁企业再重读身份与动作，使撤权与写入有明确提交顺序。
     *
     * @param actions 任一满足即可的已实现动作，至少一项，不接受外部输入通配符
     * @return 当前有资格账户，不为空
     * @throws ApiException 匿名/失效401或无动作资格403
     */
    public AccountDO require(String... actions) {
        AccountDO actor = current();
        if (TransactionSynchronizationManager.isActualTransactionActive()
                && !TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            authorization.lockTenant(actor.getTenantId());
            actor = current();
        }
        List<String> values = permissions(actor);
        for (String action : actions) if (values.contains(action)) return actor;
        throw new ApiException(403, "FORBIDDEN", "当前角色没有此操作权限");
    }

    /**
     * @param actor 当前有效账户，不为空
     * @return 当前动作并集，无权限时空列表，不缓存
     */
    public List<String> permissions(AccountDO actor) {
        return authorization.effective(actor.getTenantId(), actor.getId());
    }

    /**
     * @return 当前会话公开信息，不含密码，不为空
     */
    @org.springframework.transaction.annotation.Transactional(
            readOnly = true,
            isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public SessionVO session() {
        AccountDO account = current();
        TenantDO tenant = mapper.findTenant(account.getTenantId());
        List<String> actions = permissions(account);
        return new SessionVO(
                account.getId(),
                account.getUsername(),
                account.getDisplayName(),
                tenant.getName(),
                account.getRole(),
                actions,
                permissionCatalog.navigation(actions, account.getTenantId()));
    }

    /**
     * @return 同企业成员管理/角色与部门分配/目录与来源授权所需的成员摘要，不含密码，不为空
     * @throws ApiException 无任一对应管理动作时拒绝
     */
    public List<MemberVO> members() {
        return mapper.listMembers(
                require(
                                PermissionCodes.MEMBER_READ,
                                PermissionCodes.ROLE_ASSIGN,
                                PermissionCodes.CATALOG_GRANT,
                                PermissionCodes.DEPARTMENT_ASSIGN)
                        .getTenantId());
    }

    /**
     * 原子创建普通成员、主部门、角色和审计；数据库全局登录名唯一，不支持隐式提权或重复创建幂等键。
     *
     * @param input 登录名、名称、启用主部门及至少一个本企业角色，本地密码和企业工号二选一
     * @return 新普通成员公开视图，不为空
     * @throws ApiException 权限不足或参数不合法时拒绝
     */
    @Transactional
    public MemberVO create(CreateMemberDTO input) {
        AccountDO actor = require(PermissionCodes.MEMBER_CREATE);
        require(PermissionCodes.ROLE_ASSIGN);
        require(PermissionCodes.DEPARTMENT_ASSIGN);
        if (input.getUsername() == null
                || !input.getUsername().matches("[a-z0-9][a-z0-9._-]{2,63}"))
            throw new ApiException(400, "INVALID_USERNAME", "登录名须为3到64位小写字母、数字、点、下划线或横线");
        String uid = input.getLdapUid();
        if (uid == null) requirePassword(input.getPassword());
        else {
            checkUid(actor, uid);
            if (!uid.equals(input.getUsername()) || input.getPassword() != null)
                throw new ApiException(400, "INVALID_LDAP", "企业成员只需工号，无需本地密码");
        }
        if (mapper.occupied(input.getUsername(), ""))
            throw new ApiException(409, "DUPLICATE_USERNAME", "登录名或工号已占用");
        String name = text(input.getDisplayName(), 80, "显示名称");
        validateInitialAssignments(actor.getTenantId(), input);
        AccountDO target = new AccountDO();
        target.setId(UUID.randomUUID().toString());
        target.setTenantId(actor.getTenantId());
        target.setUsername(input.getUsername());
        target.setDisplayName(name);
        target.setRole("MEMBER");
        target.setEnabled(true);
        target.setLdapUid(uid);
        target.setPasswordHash(uid == null ? passwords.encode(input.getPassword()) : "!");
        mapper.insertAccount(target);
        organization.assign(actor.getTenantId(), target.getId(), input.getDepartmentId(), 0);
        for (String roleId : input.getRoleIds())
            authorization.addMemberRole(actor.getTenantId(), target.getId(), roleId);
        mapper.audit(
                actor.getTenantId(), actor.getId(), "member.department_changed", target.getId());
        mapper.audit(actor.getTenantId(), actor.getId(), "member.roles_changed", target.getId());
        mapper.audit(actor.getTenantId(), actor.getId(), "member.created", target.getId());
        return new MemberVO(
                target.getId(),
                target.getUsername(),
                target.getDisplayName(),
                target.getRole(),
                true,
                uid);
    }

    /**
     * 企业写锁内核验初始授权，避免创建半成品成员或绕过独立分配权限；无默认角色或默认部门。
     *
     * @param tenantId 当前企业UUID，不为空
     * @param input 新成员明确的部门与角色，不为空
     * @throws ApiException 缺失或重复400，外企业对象404，停用部门或上级409
     */
    private void validateInitialAssignments(String tenantId, CreateMemberDTO input) {
        if (input.getDepartmentId() == null || input.getDepartmentId().trim().isEmpty())
            throw new ApiException(400, "DEPARTMENT_REQUIRED", "请选择所属部门");
        List<String> roles = input.getRoleIds();
        if (roles == null
                || roles.isEmpty()
                || roles.size() > 100
                || roles.contains(null)
                || new java.util.HashSet<>(roles).size() != roles.size())
            throw new ApiException(400, "INVALID_ROLES", "请选择至少一个不重复的角色，最多100项");
        for (String id : roles)
            if (authorization.role(tenantId, id) == null)
                throw new ApiException(404, "NOT_FOUND", "角色不存在");
        List<com.code2knowledge.organization.domain.vo.DepartmentVO> rows =
                organization.departments(tenantId);
        String current = input.getDepartmentId();
        java.util.Set<String> seen = new java.util.HashSet<>();
        while (!current.isEmpty()) {
            if (!seen.add(current) || seen.size() > 16)
                throw new ApiException(409, "DEPARTMENT_CONFLICT", "部门层级异常，请重新加载");
            com.code2knowledge.organization.domain.vo.DepartmentVO selected = null;
            for (com.code2knowledge.organization.domain.vo.DepartmentVO row : rows)
                if (row.getId().equals(current)) {
                    selected = row;
                    break;
                }
            if (selected == null) throw new ApiException(404, "NOT_FOUND", "部门不存在");
            if (!selected.isEnabled())
                throw new ApiException(409, "DEPARTMENT_DISABLED", "部门或上级已停用");
            current = selected.getParentId();
        }
    }

    /**
     * 修改同企业普通成员状态；管理员不可通过此入口被禁用，无事件投递或会话批量删除。
     *
     * @param id 普通成员UUID，不为空
     * @param input 目标启用状态，不为空且enabled必填
     * @throws ApiException 状态为空或目标非同企业普通成员时拒绝
     */
    @Transactional
    public void status(String id, MemberStatusDTO input) {
        AccountDO actor = require(PermissionCodes.MEMBER_STATUS);
        if (input.getEnabled() == null) throw new ApiException(400, "INVALID_STATUS", "请选择启用状态");
        if (mapper.setEnabled(actor.getTenantId(), id, input.getEnabled()) != 1)
            throw new ApiException(404, "NOT_FOUND", "普通成员不存在");
        mapper.audit(
                actor.getTenantId(),
                actor.getId(),
                input.getEnabled() ? "member.enabled" : "member.disabled",
                id);
    }

    /**
     * 校验授权目标，外企业ID与不存在ID均返回404。
     *
     * @param id 目标成员UUID，不为空
     * @param tenantId 从操作者解析的企业UUID，不为空
     * @return 同企业普通成员，不为空；允许禁用成员已有授权被撤销
     * @throws ApiException 不属于当前企业普通成员时拒绝
     */
    public AccountDO member(String id, String tenantId) {
        AccountDO account = mapper.findById(id);
        if (account == null
                || !tenantId.equals(account.getTenantId())
                || !"MEMBER".equals(account.getRole()))
            throw new ApiException(404, "NOT_FOUND", "普通成员不存在");
        return account;
    }

    /**
     * 校验BCrypt输入字节范围，禁止静默截断与控制字符。
     *
     * @param password 待校验密码，不可为空，16到72个ASCII可打印字符
     * @throws ApiException 密码不符合长度或字符约束时拒绝
     */
    public static void requirePassword(String password) {
        if (password == null || !password.matches("[\\x21-\\x7e]{16,72}"))
            throw new ApiException(400, "INVALID_PASSWORD", "密码须为16到72个非空格ASCII字符");
    }

    /**
     * 校验短文本，不改变有效内容的大小写。
     *
     * @param value 待校验文本，null非法
     * @param max 最大字符数，单位字符，正数
     * @param label 面向用户的字段名称，不为空
     * @return 去除首尾空格后的文本，不为空
     * @throws ApiException 空白或超长时拒绝
     */
    public static String text(String value, int max, String label) {
        if (value == null || value.trim().isEmpty() || value.trim().length() > max)
            throw new ApiException(400, "INVALID_TEXT", label + "不能为空且不能超过" + max + "字符");
        return value.trim();
    }

    /**
     * @param id 同企业普通成员UUID
     * @throws ApiException
     *     缺删除动作403、目标404、本人/初始管理员或在途任务/审核409；企业锁与账户锁顺序一致，删除及身份版本失效、成员分配清理和审计原子提交，保留登录名及历史记录，无恢复
     */
    @Transactional
    public void delete(String id) {
        AccountDO actor = require("member.delete");
        if (actor.getId().equals(id)) throw new ApiException(409, "PROTECTED_MEMBER", "不能删除当前登录成员");
        AccountDO target = mapper.lockById(id);
        if (target == null || !actor.getTenantId().equals(target.getTenantId()))
            throw new ApiException(404, "NOT_FOUND", "成员不存在");
        if (!"MEMBER".equals(target.getRole()))
            throw new ApiException(409, "PROTECTED_MEMBER", "初始管理员不能删除");
        if (mapper.deletionBlockers(actor.getTenantId(), id) > 0)
            throw new ApiException(409, "RESOURCE_IN_USE", "成员存在在途任务或待审核，请先处理");
        if (mapper.markDeleted(actor.getTenantId(), id) != 1)
            throw new ApiException(409, "RESOURCE_CHANGED", "成员已变化，请刷新列表");
        mapper.clearDeletedRoles(actor.getTenantId(), id);
        mapper.clearDeletedDepartment(actor.getTenantId(), id);
        mapper.audit(actor.getTenantId(), actor.getId(), "member.deleted", id);
    }
}
