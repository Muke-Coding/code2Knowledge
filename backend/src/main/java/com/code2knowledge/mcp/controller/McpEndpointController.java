package com.code2knowledge.mcp.controller;

import com.code2knowledge.mcp.domain.dto.McpEndpointCreateDTO;
import com.code2knowledge.mcp.domain.vo.*;
import com.code2knowledge.mcp.service.McpAccessService;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** 浏览器接入治理API；会话和knowledge.mcp.manage，写入另须CSRF；令牌响应禁止缓存，工具路由不使用此身份。 */
@RestController
@Profile("platform")
@RequiredArgsConstructor
@RequestMapping("/api/v1/mcp-endpoints")
public class McpEndpointController {
    /** 凭证治理服务，控制事务、当前权限与审计。 */
    private final McpAccessService service;

    /**
     * @param page 起始1页码
     * @return 20条元数据；401未登录/403动作/400页码，无写副作用、不含令牌
     */
    @GetMapping
    public List<McpEndpointVO> list(@RequestParam(defaultValue = "1") int page) {
        return service.list(page);
    }

    /**
     * @param input 名称和明确范围
     * @return 一次性凭证；401/403含CSRF/404集合/400参数，创建消费身份
     */
    @PostMapping
    public ResponseEntity<McpCredentialVO> create(@RequestBody McpEndpointCreateDTO input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.create(input));
    }

    /**
     * @param id 接入UUID
     * @param revision 当前控制版本
     * @return 一次性新令牌；401/403含CSRF/404对象/409版本，立即废弃旧凭证
     */
    @PostMapping("/{id}/rotate")
    public ResponseEntity<McpCredentialVO> rotate(
            @PathVariable String id, @RequestParam int revision) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.change(id, revision, true));
    }

    /**
     * @param id 接入UUID
     * @param revision 当前控制版本
     * @return 204；401/403含CSRF/404对象/409版本，撤销后不能恢复，范围与审计保留
     */
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> revoke(@PathVariable String id, @RequestParam int revision) {
        service.change(id, revision, false);
        return ResponseEntity.noContent().build();
    }

    /**
     * 会话身份须持knowledge.mcp.delete且通过CSRF；逻辑删除后令牌立即失效，历史审计与范围保留。
     *
     * @param id 接入UUID，不为空
     * @param revision 当前控制版本
     * @return 204无正文；401未登录、403权限或CSRF、404不存在或跨企业、409版本冲突
     */
    @DeleteMapping("/{id}/removal")
    public ResponseEntity<Void> delete(@PathVariable String id, @RequestParam int revision) {
        service.delete(id, revision);
        return ResponseEntity.noContent().build();
    }
}
