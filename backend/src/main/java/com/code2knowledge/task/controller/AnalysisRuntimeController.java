package com.code2knowledge.task.controller;

import com.code2knowledge.task.domain.dto.TaskClaimDTO;
import com.code2knowledge.task.domain.vo.AnalysisLeaseVO;
import com.code2knowledge.task.service.AnalysisService;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

/** 逆向领取独立设备路由；只认证设备Bearer、不接受Cookie，故无CSRF；同设备预检和逆向共享容量1。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
public class AnalysisRuntimeController {
    /** 原子领取与当前逐项授权。 */
    private final AnalysisService service;

    /**
     * @param header 专用设备Bearer，缺失401
     * @param input 执行契约版本3；旧版本在授租前409拒绝
     * @return 固定全部来源与范围，协议409；无模型配置/凭证/脚本，领取产生45秒租约
     */
    @PostMapping("/runtime/v1/analyses/claim")
    public AnalysisLeaseVO claim(
            @RequestHeader(value = "Authorization", required = false) String header,
            @RequestBody TaskClaimDTO input) {
        return service.claim(header, input);
    }

    /**
     * @param header 专用设备Bearer，不接受会话身份，设备协议豁免CSRF
     * @param id 已分配当前设备的逆向任务UUID
     * @param input 租约身份、片段序号与Agent原始字节Base64
     * @return 有效确认；400参数/401设备/404对象，旧租约valid=false；同片段序号幂等持久化并续租
     */
    @PostMapping("/runtime/v1/analyses/{id}/events")
    public com.code2knowledge.task.domain.vo.TaskAckVO event(
            @org.springframework.web.bind.annotation.RequestHeader(
                            value = "Authorization",
                            required = false)
                    String header,
            @org.springframework.web.bind.annotation.PathVariable String id,
            @org.springframework.web.bind.annotation.RequestBody
                    com.code2knowledge.task.domain.dto.ExecutionEventDTO input) {
        return service.event(header, id, input);
    }
}
