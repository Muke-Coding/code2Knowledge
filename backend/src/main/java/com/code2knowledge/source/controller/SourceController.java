package com.code2knowledge.source.controller;

import com.code2knowledge.catalog.domain.vo.SystemVO;
import com.code2knowledge.source.domain.dto.SaveSourceDTO;
import com.code2knowledge.source.domain.dto.SourceGrantDTO;
import com.code2knowledge.source.domain.dto.SourceRevisionDTO;
import com.code2knowledge.source.domain.vo.SourceCheckVO;
import com.code2knowledge.source.domain.vo.SourceGrantVO;
import com.code2knowledge.source.domain.vo.SourcePageVO;
import com.code2knowledge.source.domain.vo.SourceVO;
import com.code2knowledge.source.service.SourceService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 浏览器来源登记入口；企业来自当前会话，未知或跨企业对象404；所有写请求需CSRF，不直接访问Mapper/DO。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/sources")
public class SourceController {
    /** 来源用例服务，统一身份、动作和资源版本判定。 */
    private final SourceService service;

    /**
     * @param page 从1开始页码，默认1
     * @param keyword 来源名检索，默认空串
     * @return 需source.read，范围由source.read.all或所属系统范围限制的分页元数据；GET无副作用，400参数/401身份/403动作
     * @param systemId 可选关联筛选条件，不扩大权限；空串不限定
     */
    @GetMapping
    public SourcePageVO list(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String systemId) {
        return service.list(page, keyword, systemId);
    }

    /**
     * @return source.create或source.update绑定选择的同企业系统摘要；GET无副作用，401身份/403动作，不授予来源或内容权
     */
    @GetMapping("/system-options")
    public List<SystemVO> systems() {
        return service.systems();
    }

    /**
     * @param id 来源UUID
     * @return 当前可见元数据；GET无副作用，401身份/404隐藏，无文件或网络探测
     */
    @GetMapping("/{id}")
    public SourceVO get(@PathVariable String id) {
        return service.get(id);
    }

    /**
     * @param id 来源UUID
     * @return source.create或source.update可见绑定摘要；GET无副作用，401身份/403动作/404隐藏
     */
    @GetMapping("/{id}/bindings")
    public List<SystemVO> bindings(@PathVariable String id) {
        return service.bindings(id);
    }

    /**
     * @param input 明确配置与关联系统JSON
     * @return 201来源；需source.create及CSRF，400参数/401身份/403动作/404绑定/409重复；写审计但不读取原料
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public SourceVO create(@RequestBody SaveSourceDTO input) {
        return service.create(input);
    }

    /**
     * @param input 1至500条无凭证定位元数据
     * @return 新建/复用计数和UUID；会话/source.create/CSRF，400参数/404系统/409配置冲突；同事务登记，不拉取代码或隐式授权
     */
    @PostMapping("/import")
    public com.code2knowledge.source.domain.vo.SourceImportVO importMetadata(
            @RequestBody List<SaveSourceDTO> input) {
        return service.importMetadata(input);
    }

    /**
     * @param id 来源UUID
     * @param input 完整配置与当前revision的JSON
     * @return 更新来源；需source.update及CSRF，400参数/401身份/403动作/404隐藏/409冲突；实际变化使旧执行快照失效，系统范围授权不变
     */
    @PutMapping("/{id}")
    public SourceVO update(@PathVariable String id, @RequestBody SaveSourceDTO input) {
        return service.update(id, input);
    }

    /**
     * @param id 来源UUID
     * @return 退役接口不返回数据；需catalog.grant会话，401身份/403动作/410改用所属系统授权，无副作用
     */
    @GetMapping("/{id}/grants")
    public List<SourceGrantVO> grants(@PathVariable String id) {
        return service.grants(id);
    }

    /**
     * @param id 来源UUID
     * @param input 同企业成员及当前来源版本JSON
     * @param allow true授予false撤销
     * @throws com.code2knowledge.common.exception.ApiException
     *     401身份/403动作/410来源授权停用；需catalog.grant及CSRF，始终拒绝写入，不扩大旧授权
     */
    @PutMapping("/{id}/grants/{allow}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void permission(
            @PathVariable String id,
            @RequestBody SourceGrantDTO input,
            @PathVariable boolean allow) {
        service.permission(id, input, allow);
    }

    /**
     * @param id 来源UUID
     * @param input 明确当前revision的JSON
     * @return 200资格检查；需source.analyze及所属系统范围和CSRF，400参数/401身份/403动作/404隐藏/409版本；不创建任务、无文件读取或模型请求
     */
    @PostMapping("/{id}/analysis-check")
    public SourceCheckVO check(@PathVariable String id, @RequestBody SourceRevisionDTO input) {
        return service.check(id, input);
    }

    /**
     * 当前会话仅启停来源，CSRF及source.status；不改变定位或绑定，实际变更使旧执行快照失效，所属系统授权保留。
     *
     * @param id 当前企业来源UUID
     * @param input 启停和版本JSON，不能为空
     * @return 200新来源；400参数、401身份、403动作、404目标、409版本冲突
     */
    @PutMapping("/{id}/status")
    public SourceVO status(
            @PathVariable String id,
            @RequestBody com.code2knowledge.source.domain.dto.SourceStatusDTO input) {
        return service.status(id, input);
    }

    /**
     * 按版本逻辑删除没有在途任务的来源；使用浏览器会话身份、CSRF 和 source.delete 独立权限。 成功返回204无正文；历史与审计保留，无恢复或物理擦除操作。
     *
     * @param id 当前企业目标UUID，不能为空
     * @param revision 已确认的当前配置版本，非负整数；查询参数必填
     * @throws com.code2knowledge.common.exception.ApiException
     *     身份失效401、无动作403、对象不可见404、受保护对象或引用/版本冲突409
     */
    @DeleteMapping("/{id}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id, @RequestParam int revision) {
        service.delete(id, revision);
    }
}
