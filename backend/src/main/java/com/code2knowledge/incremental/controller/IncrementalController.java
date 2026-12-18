package com.code2knowledge.incremental.controller;

import com.code2knowledge.incremental.domain.dto.*;
import com.code2knowledge.incremental.service.*;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

/** 浏览器写操作校验会话和CSRF；设备路由仅接受专用Bearer。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
public class IncrementalController {
    /** 人工入口。 */
    private final IncrementalService updates;

    /** 只读仓库检查。 */
    private final CheckService checks;

    /** 业务差异。 */
    private final DifferenceService differences;

    /**
     * @param id 集合
     * @return 当前授权包状态，无权限403，不派发任务
     */
    @GetMapping("/api/v1/incremental/{id}/status")
    public List<Map<String, Object>> status(@PathVariable String id) {
        return updates.status(id);
    }

    /**
     * @param id 集合
     * @param input 当前操作者选择
     * @return 检查或工单结果，授权不足403、版本过期409
     */
    @PostMapping("/api/v1/incremental/{id}/run")
    public Map<String, Object> run(@PathVariable String id, @RequestBody UpdateRequestDTO input) {
        return updates.run(
                id,
                input.getPackageId(),
                input.getDeviceId(),
                input.getAgentId(),
                input.getMode(),
                input.getRequestId());
    }

    /**
     * @param id 候选
     * @param reviewId 可选受派审核
     * @return 已授权差异
     * @throws Exception 身份、完整性或读取失败
     */
    @GetMapping("/api/v1/incremental/diff/{id}")
    public Map<String, Object> diff(
            @PathVariable String id, @RequestParam(defaultValue = "") String reviewId)
            throws Exception {
        return differences.diff(id, reviewId);
    }

    /**
     * @param header 本机凭证
     * @return 租约与仓库范围，身份无效401
     */
    @PostMapping("/runtime/v1/incremental/claim")
    public Map<String, Object> claim(
            @RequestHeader(value = "Authorization", required = false) String header) {
        return checks.claim(header);
    }

    /**
     * @param header 本机凭证
     * @param input 租约与统计
     * @return 写入确认
     * @throws Exception 租约冲突409、错误参数400
     */
    @PostMapping("/runtime/v1/incremental/result")
    public Map<String, Boolean> result(
            @RequestHeader(value = "Authorization", required = false) String header,
            @RequestBody CheckResultDTO input)
            throws Exception {
        return checks.result(header, input);
    }
}
