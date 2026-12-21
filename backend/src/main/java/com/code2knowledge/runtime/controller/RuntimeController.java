package com.code2knowledge.runtime.controller;

import com.code2knowledge.runtime.domain.dto.RedeemDTO;
import com.code2knowledge.runtime.domain.vo.*;
import com.code2knowledge.runtime.service.RuntimeService;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 设备配对与心跳入口，不建立用户会话；任务和诊断由各自专用协议控制器校验，不授权浏览器业务API。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/runtime/v1")
public class RuntimeController {
    /** 接入服务，验证码/专用Bearer而非浏览器会话。 */
    private final RuntimeService runtime;

    /**
     * 设备使用配对码换专用凭证；无Cookie认证，不需CSRF；201成功、400输入、401无效、409协议、429限速。
     *
     * @param input 单次码及自报元数据，不为空，禁止日志记录
     * @return 仅本次返回的设备凭证，调用端须安全持久化，不为空
     */
    @PostMapping("/pair")
    @ResponseStatus(HttpStatus.CREATED)
    public DeviceCredentialVO redeem(@RequestBody RedeemDTO input) {
        return runtime.redeem(input);
    }

    /**
     * 设备主动心跳；只接受Authorization Bearer，无Cookie认证，不需CSRF；200确认、401失效。
     *
     * @param authorization 设备专用Bearer，缺失为null且被拒绝，不记录
     * @param build 可选自报构建摘要，不作为认证依据
     * @param builtAt 可选构建时间数字字符串
     * @return 当前设备心跳确认，不为空
     */
    @PostMapping("/heartbeat")
    public HeartbeatVO heartbeat(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @RequestHeader(value = "X-C2K-Build", required = false) String build,
            @RequestHeader(value = "X-C2K-Built-At", required = false) String builtAt) {
        return runtime.heartbeat(
                authorization,
                build == null && builtAt == null ? "" : build,
                build == null && builtAt == null ? "" : builtAt);
    }

    /**
     * @param authorization 设备Bearer，不接受Cookie，设备协议无CSRF
     * @param input 固定CLI探测清单，不含任意正文
     * @return 心跳确认；400非法输入、401设备失效；覆盖本设备清单
     */
    @PostMapping("/inventory")
    public HeartbeatVO inventory(
            @RequestHeader(value = "Authorization", required = false) String authorization,
            @RequestBody com.code2knowledge.runtime.domain.dto.AgentInventoryDTO input) {
        return runtime.inventory(authorization, input);
    }
}
