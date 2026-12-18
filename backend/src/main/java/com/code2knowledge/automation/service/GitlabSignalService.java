package com.code2knowledge.automation.service;

import com.code2knowledge.automation.domain.dto.GitlabProjectDTO;
import com.code2knowledge.automation.domain.dto.GitlabPushDTO;
import com.code2knowledge.automation.domain.entity.UpdatePolicyDO;
import com.code2knowledge.automation.mapper.UpdatePolicyMapper;
import com.code2knowledge.common.exception.ApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** 只受理已配置系统的 GitLab Push Hook，事件永不直接触发模型、执行或发布。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class GitlabSignalService {
    /** 匹配授权系统及持久化事件。 */
    private final UpdatePolicyMapper mapper;

    /** 先验令牌再读取请求。 */
    private final ObjectMapper json;

    /** 网络读取完成后才加锁，去重与唤醒同事务。 */
    private final TransactionTemplate transaction;

    /**
     * @param value 令牌或内部事件键 @return SHA-256 十六进制摘要 @throws IllegalStateException JDK 缺少必备算法
     */
    static String digest(String value) {
        try {
            return new String(
                    org.springframework.security.crypto.codec.Hex.encode(
                            MessageDigest.getInstance("SHA-256")
                                    .digest(value.getBytes(StandardCharsets.UTF_8))));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("缺少 SHA-256 算法", e);
        }
    }

    /**
     * @param policy 当前策略 @param hash 请求摘要 @throws ApiException 未配置与错误令牌均返回 401
     */
    private void verify(UpdatePolicyDO policy, String hash) {
        if (policy == null
                || !"WEBHOOK".equals(policy.getTrigger())
                || !MessageDigest.isEqual(
                        policy.getSecretDigest().getBytes(StandardCharsets.US_ASCII),
                        hash.getBytes(StandardCharsets.US_ASCII)))
            throw new ApiException(401, "INVALID_HOOK", "推送身份无效");
    }

    /**
     * @param url 登记或推送的克隆地址 @return 只移除尾斜线和 .git，不接受猜测出来的项目别名
     */
    private String normalize(String url) {
        return url == null ? "" : url.replaceFirst("(?:\\.git)?/?$", "");
    }

    /**
     * @param system 系统标识 @param token GitLab 密钥头 @param event 事件种类 @param eventId 推送事件标识，可空
     * @param body 原始流，仅读取推送元数据 @throws ApiException 无效令牌或畸形请求，其他分支及重复通知不产生副作用
     */
    public void accept(
            String system, String token, String event, String eventId, InputStream body) {
        String hash = digest(token == null ? "" : token);
        verify(mapper.find(system, false), hash);
        if (!"Push Hook".equals(event)) return;
        GitlabPushDTO push;
        try {
            push = json.readValue(body, GitlabPushDTO.class);
        } catch (IOException e) {
            throw new ApiException(400, "INVALID_PUSH", "推送格式错误");
        }
        if (push == null
                || push.getRef() == null
                || !push.getRef().startsWith("refs/heads/")
                || push.getProject() == null
                || push.getAfter() == null
                || !push.getAfter().matches("[0-9a-f]{40}(?:[0-9a-f]{24})?")
                || push.getAfter().matches("0+")) return;
        GitlabProjectDTO project = push.getProject();
        transaction.executeWithoutResult(
                status -> {
                    verify(mapper.find(system, true), hash);
                    for (String repo : mapper.repositories(system, push.getRef().substring(11))) {
                        if (!Arrays.asList(
                                        normalize(project.getHttpUrl()),
                                        normalize(project.getSshUrl()),
                                        normalize(project.getWebUrl()))
                                .contains(normalize(repo))) continue;
                        String key =
                                digest(
                                        repo
                                                + "\n"
                                                + push.getRef()
                                                + "\n"
                                                + push.getBefore()
                                                + "\n"
                                                + push.getAfter()
                                                + "\n"
                                                + (eventId == null ? "" : eventId));
                        if (mapper.recordSignal(system, repo, push.getRef().substring(11), key)
                                == 1) mapper.signal(system);
                        break;
                    }
                });
    }
}
