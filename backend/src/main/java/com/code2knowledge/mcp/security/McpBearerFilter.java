package com.code2knowledge.mcp.security;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.common.response.ErrorVO;
import com.code2knowledge.mcp.service.McpAccessService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.*;
import java.util.*;
import org.springframework.web.filter.OncePerRequestFilter;

/** 仅MCP的无会话边界；拒绝浏览器Origin，32KiB正文和每身份每分钟120请求，令牌绝不写请求属性或日志。 */
public class McpBearerFilter extends OncePerRequestFilter {
    /** 每次核对当前消费身份。 */
    private final McpAccessService access;

    /** 固定错误序列化，禁止回传请求正文。 */
    private final ObjectMapper json;

    /** 最多1024个身份窗口；锁内同步维护，防止无限增长。 */
    private final Map<String, long[]> windows = new LinkedHashMap<>();

    /**
     * @param access 凭证服务，不为空
     * @param json 安全序列化器，不为空
     */
    public McpBearerFilter(McpAccessService access, ObjectMapper json) {
        this.access = access;
        this.json = json;
    }

    /**
     * @param request MCP请求
     * @param response HTTP响应
     * @param chain 后续官方SDK Servlet
     * @throws ServletException 下游容器失败
     * @throws IOException 客户端读写失败；401身份/403来源/413大小/429速率，禁止Cookie代替Bearer
     */
    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        try {
            if (request.getHeader("Origin") != null)
                throw new ApiException(403, "MCP_ORIGIN_FORBIDDEN", "MCP不接受浏览器跨源请求");
            String header = request.getHeader("Authorization");
            if (header == null || !header.matches("Bearer c2k_mcp_[A-Za-z0-9_-]{43}"))
                throw new ApiException(401, "MCP_UNAUTHENTICATED", "请提供MCP专用凭证");
            String hash = McpAccessService.hash(header.substring(7));
            String id = access.authenticate(hash).getId();
            if (!allow(id)) throw new ApiException(429, "MCP_RATE_LIMIT", "请求过于频繁，请稍后重试");
            if (request.getContentLengthLong() > 32768)
                throw new ApiException(413, "MCP_REQUEST_TOO_LARGE", "MCP正文超过32KiB");
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            int count;
            while ((count = request.getInputStream().read(buffer)) != -1) {
                if (output.size() + count > 32768)
                    throw new ApiException(413, "MCP_REQUEST_TOO_LARGE", "MCP正文超过32KiB");
                output.write(buffer, 0, count);
            }
            request.setAttribute("c2k.mcp.hash", hash);
            response.setHeader("Cache-Control", "no-store");
            chain.doFilter(new BufferedMcpRequest(request, output.toByteArray()), response);
        } catch (ApiException error) {
            response.setStatus(error.getStatus());
            response.setContentType("application/json;charset=UTF-8");
            json.writeValue(
                    response.getOutputStream(), new ErrorVO(error.getCode(), error.getMessage()));
        }
    }

    /**
     * @param id 已认证独立身份
     * @return 当前60秒窗口未超过120次为true；进程限流不声称分布式全局限流
     */
    private synchronized boolean allow(String id) {
        long now = System.currentTimeMillis();
        long[] window = windows.get(id);
        if (window == null || now - window[0] >= 60000) {
            if (windows.size() >= 1024) windows.remove(windows.keySet().iterator().next());
            window = new long[] {now, 0};
            windows.put(id, window);
        }
        return ++window[1] <= 120;
    }
}
