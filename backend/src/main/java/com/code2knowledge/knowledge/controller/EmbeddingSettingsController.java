package com.code2knowledge.knowledge.controller;

import com.code2knowledge.knowledge.domain.dto.EmbeddingSettingsDTO;
import com.code2knowledge.knowledge.service.EmbeddingSettingsService;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.*;

/** 私有化平台嵌入设置入口；会话身份和embedding.configure动作，写入需CSRF，不读取设备模型配置。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/embedding-settings")
public class EmbeddingSettingsController {
    /** 原子私有设置与真实模型探测服务。 */
    private final EmbeddingSettingsService service;

    /**
     * @return 脱敏设置；401身份/403无动作，无副作用
     */
    @GetMapping
    public Map<String, Object> get() {
        return service.get();
    }

    /**
     * @return 内置模型安装列表；会话认证及embedding.configure，GET无需CSRF，401/403；不下载模型或修改设置
     */
    @GetMapping("/models")
    public java.util.List<Map<String, Object>> models() {
        return service.models();
    }

    /**
     * @param input 当前版本和模型设置，密钥仅写 @return 测试成功后保存设置；CSRF，400输入/409版本/503模型失败，旧向量保留
     */
    @PutMapping
    public Map<String, Object> save(@RequestBody EmbeddingSettingsDTO input) {
        return service.update(input, true);
    }

    /**
     * @param input 待测设置与可选凭证 @return 实际维度；CSRF，400/409/503，不保存，固定测试文字会发送至模型
     */
    @PostMapping("/test")
    public Map<String, Object> test(@RequestBody EmbeddingSettingsDTO input) {
        return service.update(input, false);
    }
}
