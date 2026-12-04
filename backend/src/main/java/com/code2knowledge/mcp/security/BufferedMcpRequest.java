package com.code2knowledge.mcp.security;

import jakarta.servlet.http.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

/** 官方Servlet仅读Reader；提供已受32KiB上限检查的正文，避免SDK无界读取客户端流。 */
public class BufferedMcpRequest extends HttpServletRequestWrapper {
    /** 已验证有界字节，生命周期仅当前请求。 */
    private final byte[] body;

    /**
     * @param request 原始请求，不为空
     * @param body 已限长UTF8正文，不为空
     */
    public BufferedMcpRequest(HttpServletRequest request, byte[] body) {
        super(request);
        this.body = body;
    }

    /**
     * @return 每次独立UTF8 Reader，限长已在前置过滤器完成
     */
    @Override
    public BufferedReader getReader() {
        return new BufferedReader(
                new InputStreamReader(new ByteArrayInputStream(body), StandardCharsets.UTF_8));
    }
}
