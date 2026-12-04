package com.code2knowledge.task.controller;

import com.code2knowledge.task.domain.dto.*;
import com.code2knowledge.task.domain.vo.*;
import com.code2knowledge.task.service.AnalysisService;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 多仓库及资料逆向Web入口；会话认证，所有写入CSRF，模型配置不属于本接口；无共享或管理员越权。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/analyses")
public class AnalysisController {
    /** 短事务业务服务，Controller不访问Mapper或实体。 */
    private final AnalysisService service;

    /**
     * @param state 可选尝试状态，空串显示全部，未知值返回400
     * @param systemId 可选当前可读系统UUID；空串不限定系统，关联不继承内容权限
     * @param keyword 可选关键词，最多120字符；空串搜索全部当前授权结果，GET不要求CSRF
     * @param page 起始1页码
     * @return 本人分页，401身份/400参数；GET只结算到期，不触发执行
     */
    @GetMapping
    public AnalysisPageVO list(
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "") String keyword,
            @RequestParam(defaultValue = "") String systemId,
            @RequestParam(defaultValue = "") String state) {
        return service.list(page, keyword, systemId, state);
    }

    /**
     * @param input 范围、全部来源版本、显式资料选择、私有设备及固定CLI标识；缺省兼容历史Claude
     * @return 201新任务或相同请求原任务；CSRF与source.analyze及逐项授权，400参数/403动作/404对象/409版本，排队不直接调用模型
     */
    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public AnalysisTaskVO create(@RequestBody AnalysisCreateDTO input) {
        return service.create(input);
    }

    /**
     * @param id 本人任务UUID
     * @return 当前任务；401身份/404对象，GET无执行副作用，不返回模型配置
     */
    @GetMapping("/{id}")
    public AnalysisTaskVO get(@PathVariable String id) {
        return service.get(id);
    }

    /**
     * @param id 本人逆向任务UUID
     * @param after 已读取序号，默认0，非负整数
     * @param attemptId 可选历史尝试UUID；空字符串使用当前尝试，仍校验当前全部来源授权
     * @return
     *     指定尝试最多200片Agent原始输出；会话与analysis.read、source.analyze及全部当前来源授权，401/403/404；GET无CSRF、无执行副作用
     */
    @GetMapping("/{id}/events")
    public java.util.List<ExecutionEventVO> events(
            @PathVariable String id,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "0") int after,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue = "")
                    String attemptId) {
        return service.events(id, after, attemptId);
    }

    /**
     * @param id 本人任务
     * @param input 当前控制版本
     * @return 取消后状态；会话/CSRF，404对象/409版本，立即拒绝旧结果但不能保证离线设备物理停止
     */
    @PostMapping("/{id}/cancel")
    public AnalysisTaskVO cancel(@PathVariable String id, @RequestBody TaskControlDTO input) {
        return service.control(id, input, false);
    }

    /**
     * @param id 本人任务
     * @param input 当前控制版本
     * @return 新尝试；会话/CSRF及全部当前来源授权，404对象/409版本，不自动迁移或换模型
     */
    @PostMapping("/{id}/retry")
    public AnalysisTaskVO retry(@PathVariable String id, @RequestBody TaskControlDTO input) {
        return service.control(id, input, true);
    }
}
