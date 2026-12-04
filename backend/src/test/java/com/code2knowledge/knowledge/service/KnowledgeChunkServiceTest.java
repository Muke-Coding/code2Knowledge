package com.code2knowledge.knowledge.service;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.Test;

/** 业务片段边界验证；覆盖中文、标题上下文、Unicode码点和空文本，不将分块正确性当作语义质量。 */
class KnowledgeChunkServiceTest {
    /** 中文段落按顺序完整保留；每片带父标题且不拆开代理对。 */
    @Test
    void preservesBusinessTextAndTitleContext() {
        StringBuilder source = new StringBuilder();
        for (int i = 0; i < 3000; i++) source.append("退款😀\n");
        List<String> chunks = KnowledgeChunkService.split("支付退款", source.toString());
        assertTrue(chunks.size() > 1);
        StringBuilder restored = new StringBuilder();
        for (String chunk : chunks) {
            assertTrue(chunk.startsWith("支付退款\n"));
            assertTrue(chunk.codePointCount(0, chunk.length()) <= 1401);
            String body = chunk.substring("支付退款\n".length());
            assertFalse(Character.isLowSurrogate(body.charAt(0)));
            restored.append(body);
        }
        assertEquals(source.toString(), restored.toString());
    }

    /** 无正文时仅使用非空标题；完全空内容不制造伪知识。 */
    @Test
    void handlesMissingBusinessContent() {
        assertEquals(
                java.util.Collections.singletonList("订单"), KnowledgeChunkService.split("订单", null));
        assertTrue(KnowledgeChunkService.split(null, "  ").isEmpty());
    }
}
