package com.code2knowledge.workorder.controller;

import com.code2knowledge.task.domain.vo.AnalysisTaskVO;
import com.code2knowledge.workorder.domain.dto.WorkorderSaveDTO;
import com.code2knowledge.workorder.domain.vo.WorkorderPageVO;
import com.code2knowledge.workorder.domain.vo.WorkorderVO;
import com.code2knowledge.workorder.service.WorkorderService;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

/** 浏览器本人工单入口；会话身份与写CSRF，analysis动作不扩大来源或设备权限，Controller无持久化访问。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/workorders")
public class WorkorderController {
    /** 持久化草稿和现有执行聚合服务。 */
    private final WorkorderService service;

    /**
     * @param page 起始1页码
     * @param keyword 可选名称，空串不限
     * @param systemId 所属系统UUID，空串不限
     * @param state 当前可见阶段，空串不限
     * @param creator 本人姓名或登录名关键词，空串不限
     * @return 本人分页；401身份/403动作/400页码；GET无写副作用
     */
    @GetMapping
    public WorkorderPageVO list(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String systemId,
            @RequestParam(defaultValue = "") String state,
            @RequestParam(defaultValue = "") String creator) {
        return service.list(page, keyword, systemId, state, creator);
    }

    /**
     * @param id 本人工单UUID
     * @return 草稿及关联，401/403/404；GET无执行副作用
     */
    @GetMapping("/{id}")
    public WorkorderVO get(@PathVariable String id) {
        return service.get(id);
    }

    /**
     * @param id 客户端UUID
     * @param input 允许未完成的草稿及版本
     * @return 保存记录；会话/CSRF/analysis.create，400字段/409冲突，不启动设备
     */
    @PutMapping("/{id}")
    public WorkorderVO save(@PathVariable String id, @RequestBody WorkorderSaveDTO input) {
        return service.save(id, input);
    }

    /**
     * @param id 本人工单UUID
     * @param input 当前版本，可附本次直接执行的完整配置
     * @return 排队任务；会话/CSRF与当前全部来源授权，400未完成/404资源/409版本；同事务关联且重复执行幂等
     */
    @PostMapping("/{id}/execute")
    public AnalysisTaskVO execute(@PathVariable String id, @RequestBody WorkorderSaveDTO input) {
        if (input == null || input.getRevision() == null)
            throw new com.code2knowledge.common.exception.ApiException(
                    400, "INVALID_WORKORDER", "请提供工单版本");
        return input.getDefinition() == null
                ? service.execute(id, input.getRevision())
                : service.submit(id, input);
    }

    /**
     * 按版本逻辑删除本人无在途任务、待审核及发布构建的工单；完成发布的知识和历史记录保留；使用浏览器会话身份、CSRF 和 workorder.delete 独立权限。
     * 成功返回204无正文；历史与审计保留，无恢复或物理擦除操作。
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
