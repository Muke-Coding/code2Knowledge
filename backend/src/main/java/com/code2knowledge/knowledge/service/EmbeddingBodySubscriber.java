package com.code2knowledge.knowledge.service;

import java.io.ByteArrayOutputStream;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;

/** 专用嵌入HTTP响应订阅器；有界收集最多2MiB，超限立即取消上游，不等待无限响应。 */
final class EmbeddingBodySubscriber implements HttpResponse.BodySubscriber<byte[]> {
    /** 整个响应完成信号；调用者另外施加20秒整体截止时间。 */
    private final CompletableFuture<byte[]> body = new CompletableFuture<>();

    /** 单请求私有缓冲，不写日志或磁盘。 */
    private final ByteArrayOutputStream output = new ByteArrayOutputStream();

    /** 单一网络订阅，超限时取消。 */
    private Flow.Subscription subscription;

    /**
     * @return 完整有界字节；失败完成为异常，不返回截断JSON
     */
    @Override
    public CompletionStage<byte[]> getBody() {
        return body;
    }

    /**
     * @param value HTTP网络订阅，不为空；每次只请求一批以限制积压
     */
    @Override
    public void onSubscribe(Flow.Subscription value) {
        subscription = value;
        value.request(1);
    }

    /**
     * @param buffers 当前响应字节批；超过2MiB取消请求并异常完成，不保留无限正文
     */
    @Override
    public void onNext(List<ByteBuffer> buffers) {
        for (ByteBuffer buffer : buffers) {
            if (buffer.remaining() > 2097152 - output.size()) {
                subscription.cancel();
                body.completeExceptionally(new IllegalStateException("嵌入响应超限"));
                return;
            }
            byte[] bytes = new byte[buffer.remaining()];
            buffer.get(bytes);
            output.write(bytes, 0, bytes.length);
        }
        subscription.request(1);
    }

    /**
     * @param error 网络异常，仅传播到固定安全错误转换层，不记录模型内容
     */
    @Override
    public void onError(Throwable error) {
        body.completeExceptionally(error);
    }

    /** 完成时一次性发布完整字节，不将部分响应视为成功。 */
    @Override
    public void onComplete() {
        body.complete(output.toByteArray());
    }
}
