package com.code2knowledge.identity.controller;

import com.code2knowledge.identity.domain.dto.*;
import com.code2knowledge.identity.domain.vo.*;
import com.code2knowledge.identity.service.IdentityService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

/** 浏览器身份与企业普通成员入口；所有身份由会话解析，禁止客户端指定企业。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1")
public class IdentityController {
    /** 身份应用服务，不直接访问Mapper或DO。 */
    private final IdentityService identity;

    /**
     * 公开取得绑定会话的CSRF值，GET无业务副作用，可能创建会话；不接受跨源凭据读取。
     *
     * @param csrf Spring解析的会话令牌，不为空
     * @return 写请求使用的头名和令牌，不为空
     */
    @GetMapping("/auth/csrf")
    public CsrfVO csrf(CsrfToken csrf) {
        return new CsrfVO(csrf.getHeaderName(), csrf.getToken());
    }

    /**
     * @return 已登录公开身份，匿名或禁用返回401；GET无需CSRF，无业务副作用
     */
    @GetMapping("/auth/session")
    public SessionVO session() {
        return identity.session();
    }

    /**
     * @return 同企业成员列表；需成员/角色/目录/来源任一管理动作的会话，401未登录/403缺少管理动作；GET无副作用
     */
    @GetMapping("/members")
    public List<MemberVO> members() {
        return identity.members();
    }

    /**
     * 持有member.create、role.assign和department.assign的会话创建普通成员并原子分配必填部门及角色，需CSRF；成功201，400参数/401身份/403资格/404部门或角色/409重名或停用部门；部门资源授权及所选角色立即生效。
     *
     * @param input 成员登录名、名称、部门ID和非空角色ID数组；企业工号替代本地初始密码，仅初始管理员可开通企业身份
     * @return 新成员公开视图，不含密码
     */
    @PostMapping("/members")
    @ResponseStatus(HttpStatus.CREATED)
    public MemberVO create(@RequestBody CreateMemberDTO input) {
        return identity.create(input);
    }

    /**
     * 持有member.status的会话启停普通成员，需CSRF；204成功，400空状态/404目标非法，立即影响既有会话。
     *
     * @param id 同企业普通成员UUID，不为空
     * @param input enabled状态JSON，必填
     */
    @PatchMapping("/members/{id}/status")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void status(@PathVariable String id, @RequestBody MemberStatusDTO input) {
        identity.status(id, input);
    }

    /**
     * 逻辑删除普通成员并使其会话及设备身份失效；使用浏览器会话身份、CSRF 和 member.delete 独立权限。 成功返回204无正文；历史与审计保留，无恢复或物理擦除操作。
     *
     * @param id 当前企业目标UUID，不能为空
     * @throws com.code2knowledge.common.exception.ApiException
     *     身份失效401、无动作403、对象不可见404、受保护对象或引用/版本冲突409
     */
    @DeleteMapping("/members/{id}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id) {
        identity.delete(id);
    }

    /**
     * 初始管理员凭会话、CSRF及成员状态权限绑定工号；成功204，冲突409，旧浏览器身份失效。
     *
     * @param id 成员标识 @param input 仅接受工号
     */
    @PutMapping("/members/{id}/ldap")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void bind(@PathVariable String id, @RequestBody java.util.Map<String, String> input) {
        identity.bind(id, input.get("ldapUid"));
    }
}
