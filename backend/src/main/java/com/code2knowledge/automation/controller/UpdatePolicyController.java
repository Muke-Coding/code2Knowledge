package com.code2knowledge.automation.controller;

import com.code2knowledge.automation.domain.dto.UpdatePolicyDTO;
import com.code2knowledge.automation.domain.vo.UpdatePolicyVO;
import com.code2knowledge.automation.service.GitlabSignalService;
import com.code2knowledge.automation.service.UpdatePolicyService;
import java.io.InputStream;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** 管理员配置与仅提交变更信号的 GitLab 推送；认证链按路径严格分离。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
public class UpdatePolicyController {
    /** 系统编辑资格及设备授权。 */
    private final UpdatePolicyService policies;

    /** 非会话式推送。 */
    private final GitlabSignalService hooks;

    /**
     * @param id 系统标识 @return 会话需系统编辑与读取资格，GET 无需 CSRF；越权 403 或 404，不泄漏令牌
     */
    @GetMapping("/api/v1/knowledge/update-policy/{id}")
    public UpdatePolicyVO get(@PathVariable String id) {
        return policies.read(id);
    }

    /**
     * @param id 系统标识 @param input 显式策略及上次版本；会话须有 CSRF 和系统编辑资格 @return 公开状态；400 非法配置，403
     *     无管理或执行权限，409 并发变更
     */
    @PutMapping("/api/v1/knowledge/update-policy/{id}")
    public UpdatePolicyVO save(@PathVariable String id, @RequestBody UpdatePolicyDTO input) {
        return policies.save(id, input);
    }

    /**
     * @param id 系统标识 @param token 已配置密钥，不使用会话及 CSRF @param event 事件类型 @param eventId 推送
     *     UUID，可缺省 @param body 推送流；通过校验仅唤醒策略，重复事件 204，凭证无效 401
     */
    @PostMapping("/api/v1/hooks/gitlab/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void push(
            @PathVariable String id,
            @RequestHeader(name = "X-Gitlab-Token", required = false) String token,
            @RequestHeader(name = "X-Gitlab-Event", required = false) String event,
            @RequestHeader(name = "X-Gitlab-Event-UUID", required = false) String eventId,
            InputStream body) {
        hooks.accept(id, token, event, eventId, body);
    }
}
