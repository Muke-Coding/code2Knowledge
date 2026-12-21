package com.code2knowledge.mainbot.controller;

import com.code2knowledge.mainbot.domain.dto.*;
import com.code2knowledge.mainbot.domain.vo.*;
import com.code2knowledge.mainbot.service.MainbotService;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

/** 浏览器主助手与设备轮次入口；浏览器写请求需会话CSRF，设备仅专用Bearer，不接受模型指定身份或任意HTTP。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
public class MainbotController {
    /**
     * @param id 本人历史会话；需登录、mainbot.use 和 CSRF。成功返回204并作废待确认操作，不可见404，执行中409。
     */
    @DeleteMapping("/api/v1/mainbot/sessions/{id}")
    @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String id) {
        service.delete(id);
    }

    /**
     * @return 当前身份可使用的系统；会话身份和mainbot.use，无副作用，401/403。
     */
    @GetMapping("/api/v1/mainbot/systems")
    public List<com.code2knowledge.catalog.domain.vo.SystemVO> systems() {
        return service.systems();
    }

    /** 当前身份、租约与固定工具编排。 */
    private final MainbotService service;

    /**
     * @return 本人已授权会话摘要；会话身份，无写副作用，401/403。
     */
    @GetMapping("/api/v1/mainbot/sessions")
    public List<MainbotSessionVO> list() {
        return service.list();
    }

    /**
     * @param input 可选系统及固定设备CLI @return 新会话；身份/CSRF及mainbot.use，400/404/409，无模型调用。
     */
    @PostMapping("/api/v1/mainbot/sessions")
    public MainbotSessionVO create(@RequestBody MainbotCreateDTO input) {
        return service.create(input);
    }

    /**
     * @param id 本人会话 @return 刷新恢复详情；逐次权限核验，401/403/404，无执行副作用。
     */
    @GetMapping("/api/v1/mainbot/sessions/{id}")
    public MainbotSessionVO get(@PathVariable String id) {
        return service.get(id);
    }

    /**
     * @param id 本人会话 @param input 唯一用户消息 @return 入队状态；身份/CSRF，400/404/409。
     */
    @PostMapping(value = "/api/v1/mainbot/sessions/{id}/messages", consumes = "application/json")
    public MainbotSessionVO message(@PathVariable String id, @RequestBody MainbotMessageDTO input) {
        return service.message(id, input);
    }

    /**
     * @param id 本人会话 @param message 消息UUID @param content 明确消息 @param files 用户选择附件 @return
     *     原子入队；Cookie/CSRF/mainbot.use，格式错误400、无权404、活动冲突409。
     */
    @PostMapping(value = "/api/v1/mainbot/sessions/{id}/messages", consumes = "multipart/form-data")
    public MainbotSessionVO files(
            @PathVariable String id,
            @RequestParam String message,
            @RequestParam String content,
            @RequestPart(required = false)
                    java.util.List<org.springframework.web.multipart.MultipartFile> files) {
        MainbotMessageDTO input = new MainbotMessageDTO();
        input.setId(message);
        input.setContent(content);
        return service.messageWithAttachments(id, input, files);
    }

    /**
     * @param id 本人会话 @param attachment 附件UUID @return 原始附件下载；当前会话身份/授权，无CSRF读取，无写入，失权404。
     */
    @GetMapping("/api/v1/mainbot/sessions/{id}/attachments/{attachment}")
    public org.springframework.http.ResponseEntity<byte[]> attachment(
            @PathVariable String id, @PathVariable String attachment) {
        MainbotAttachmentContentVO value = service.attachment(id, attachment);
        return org.springframework.http.ResponseEntity.ok()
                .header("Cache-Control", "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .header(
                        "Content-Disposition",
                        org.springframework.http.ContentDisposition.attachment()
                                .filename(value.getName(), java.nio.charset.StandardCharsets.UTF_8)
                                .build()
                                .toString())
                .contentType(org.springframework.http.MediaType.parseMediaType(value.getMimeType()))
                .body(value.getContent());
    }

    /**
     * @param header 当前设备身份 @param turnId 活动轮次 @param attachment 附件UUID @param input 本轮短期租约 @return
     *     Base64正文；无Cookie/CSRF，逐次鉴权，失权或跨会话404、失租409。
     */
    @PostMapping("/runtime/v1/mainbot/turns/{turnId}/attachments/{attachment}")
    public java.util.Map<String, Object> runtimeAttachment(
            @RequestHeader(value = "Authorization", required = false) String header,
            @PathVariable String turnId,
            @PathVariable String attachment,
            @RequestBody MainbotRuntimeDTO input) {
        return service.runtimeAttachment(header, turnId, input, attachment);
    }

    /**
     * @param id 本人会话 @return 取消状态；身份/CSRF，撤销当前设备轮次，401/403/404。
     */
    @PostMapping("/api/v1/mainbot/sessions/{id}/cancel")
    public MainbotSessionVO cancel(@PathVariable String id) {
        return service.cancel(id);
    }

    /**
     * @param id 本人会话 @param actionId 不可变确认单 @return 同事务业务结果；身份/CSRF及原业务动作，403/404/409，重复幂等。
     */
    @PostMapping("/api/v1/mainbot/sessions/{id}/actions/{actionId}/confirm")
    public MainbotSessionVO confirm(@PathVariable String id, @PathVariable String actionId) {
        return service.action(id, actionId, true);
    }

    /**
     * @param id 本人会话 @param actionId 不可变确认单 @return 拒绝状态；身份/CSRF，401/403/404，不执行业务写入。
     */
    @PostMapping("/api/v1/mainbot/sessions/{id}/actions/{actionId}/reject")
    public MainbotSessionVO reject(@PathVariable String id, @PathVariable String actionId) {
        return service.action(id, actionId, false);
    }

    /**
     * @param header 设备Bearer @param version 固定2 @return
     *     容量1租约；无Cookie/CSRF，401/403/404/409，领取后模型由设备执行。
     */
    @PostMapping("/runtime/v1/mainbot/claim")
    public MainbotLeaseVO claim(
            @RequestHeader(value = "Authorization", required = false) String header,
            @RequestHeader(value = "X-C2K-Mainbot-Version", defaultValue = "0") String version) {
        return service.claim(header, version);
    }

    /**
     * @param header 设备Bearer @param turnId 轮次 @param input 租约 @return
     *     当前有效性；无CSRF，401或valid=false，不复活过期轮次。
     */
    @PostMapping("/runtime/v1/mainbot/turns/{turnId}/renew")
    public MainbotAckVO renew(
            @RequestHeader(value = "Authorization", required = false) String header,
            @PathVariable String turnId,
            @RequestBody MainbotRuntimeDTO input) {
        return service.renew(header, turnId, input);
    }

    /**
     * @param header 设备Bearer @param turnId 轮次 @param input 不可变事件 @return
     *     持久化确认；无CSRF，400/401/404/409。
     */
    @PostMapping("/runtime/v1/mainbot/turns/{turnId}/events")
    public MainbotAckVO event(
            @RequestHeader(value = "Authorization", required = false) String header,
            @PathVariable String turnId,
            @RequestBody MainbotRuntimeDTO input) {
        return service.event(header, turnId, input);
    }

    /**
     * @param header 设备Bearer @param turnId 轮次 @param input 租约 @return
     *     固定工具Schema；无CSRF，逐次鉴权，401/403/404/409。
     */
    @PostMapping("/runtime/v1/mainbot/turns/{turnId}/catalog")
    public Map<String, Object> catalog(
            @RequestHeader(value = "Authorization", required = false) String header,
            @PathVariable String turnId,
            @RequestBody MainbotRuntimeDTO input) {
        return service.catalog(header, turnId, input);
    }

    /**
     * @param header 设备Bearer @param turnId 轮次 @param input 固定工具及参数 @return
     *     只读结果或待确认单；无CSRF，写工具不直接执行业务，400/401/404/409。
     */
    @PostMapping("/runtime/v1/mainbot/turns/{turnId}/tools")
    public MainbotToolResultVO tool(
            @RequestHeader(value = "Authorization", required = false) String header,
            @PathVariable String turnId,
            @RequestBody MainbotRuntimeDTO input) {
        try {
            return service.tool(header, turnId, input);
        } catch (com.code2knowledge.mainbot.service.MainbotToolFailure failure) {
            return new MainbotToolResultVO(
                    false, java.util.Collections.emptyMap(), failure.getMessage());
        }
    }

    /**
     * @param header 设备Bearer @param turnId 轮次 @param input 终态 @return
     *     幂等完成ACK；无CSRF，401/403/404/409，不替代工单执行结果。
     */
    @PostMapping("/runtime/v1/mainbot/turns/{turnId}/complete")
    public MainbotAckVO complete(
            @RequestHeader(value = "Authorization", required = false) String header,
            @PathVariable String turnId,
            @RequestBody MainbotRuntimeDTO input) {
        return service.complete(header, turnId, input);
    }
}
