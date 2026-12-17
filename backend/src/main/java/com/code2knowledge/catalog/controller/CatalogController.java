package com.code2knowledge.catalog.controller;

import com.code2knowledge.catalog.domain.dto.*;
import com.code2knowledge.catalog.domain.vo.*;
import com.code2knowledge.catalog.service.CatalogService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 系统目录HTTP入口；会话解析企业，管理资格不等于知识或来源阅读权限。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/systems")
public class CatalogController {
    /** 系统目录与系统资源授权服务，不依赖持久化对象。 */
    private final CatalogService catalog;

    /**
     * @return 当前可见目录数组，需会话身份，401未登录；GET无需CSRF，不返回隐藏数量
     */
    @GetMapping
    public List<SystemVO> list() {
        return catalog.list();
    }

    /**
     * @param id 系统UUID，不为空
     * @return 当前可读目录；需会话，404隐藏不存在或越权，无副作用
     */
    @GetMapping("/{id}")
    public SystemVO get(@PathVariable String id) {
        return catalog.get(id);
    }

    /**
     * 持有catalog.create的会话创建目录，需CSRF；201成功，400参数/403资格/409重名，无隐式成员授权。
     *
     * @param input 系统名称及描述JSON，不为空
     * @return 新目录元数据，不为空
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public SystemVO create(@RequestBody CreateSystemDTO input) {
        return catalog.create(input);
    }

    /**
     * 更新当前企业中可见的系统，保留原系统标识与授权。
     *
     * @param id 系统标识
     * @param input 名称和说明
     * @return 更新后的系统
     */
    @PutMapping("/{id}")
    public SystemVO update(@PathVariable String id, @RequestBody CreateSystemDTO input) {
        return catalog.update(id, input);
    }

    /**
     * @param id 同企业系统UUID，不为空
     * @return 读取授权列表，需catalog.grant会话，401/403/404，无副作用
     */
    @GetMapping("/{id}/grants")
    public List<GrantVO> grants(@PathVariable String id) {
        return catalog.grants(id);
    }

    /**
     * 持有catalog.grant的会话幂等授予系统及所属来源资源范围（不授予catalog.read动作），需CSRF；204成功，403资格/404跨企业或目标非法。
     *
     * @param id 同企业系统UUID，不为空
     * @param input 同企业账号ID，不为空
     */
    @PostMapping("/{id}/grants")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void grant(@PathVariable String id, @RequestBody GrantDTO input) {
        catalog.permission(id, input.getMemberId(), true);
    }

    /**
     * 持有catalog.grant的会话幂等撤销系统及所属来源资源范围（不撤销catalog.read动作），需CSRF；204成功，403资格/404非法目标，下一次读取立即生效。
     *
     * @param id 同企业系统UUID，不为空
     * @param memberId 同企业账号UUID，不为空
     */
    @DeleteMapping("/{id}/grants/{memberId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void revoke(@PathVariable String id, @PathVariable String memberId) {
        catalog.permission(id, memberId, false);
    }

    /**
     * 逻辑删除没有有效来源关联的系统目录；使用浏览器会话身份、CSRF 和 catalog.delete 独立权限。 成功返回204无正文；历史与审计保留，无恢复或物理擦除操作。
     *
     * @param id 当前企业目标UUID，不能为空
     * @throws com.code2knowledge.common.exception.ApiException
     *     身份失效401、无动作403、对象不可见404、受保护对象或引用/版本冲突409
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id) {
        catalog.delete(id);
    }
}
