package com.code2knowledge.gitlab.service;

import java.io.ByteArrayOutputStream;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;

/** GitLab单次API的有界响应收集器；逐批背压并在8MiB停止，不限制逆向任务时间或日志累计量。 */
final class GitLabResponseBody implements HttpResponse.BodySubscriber<byte[]> {
    /** 本次响应最大字节，知识blob为4MiB，API为8MiB。 */
    private final int maximum;

    /**
     * @param maximum 当前响应最大字节，不是任务总量限制
     */
    GitLabResponseBody(int maximum) {
        this.maximum = maximum;
    }

    /** 当前响应字节，不跨请求共享。 */
    private final ByteArrayOutputStream bytes = new ByteArrayOutputStream();

    /** HTTP客户端等待的完成信号。 */
    private final CompletableFuture<byte[]> result = new CompletableFuture<>();

    /** 上游订阅，仅HTTP回调线程顺序访问。 */
    private Flow.Subscription subscription;

    /**
     * @return 仅完整响应可用；网络或大小失败为异常完成
     */
    @Override
    public CompletionStage<byte[]> getBody() {
        return result;
    }

    /**
     * @param value 上游订阅；一次请求只允许一个，按批读取避免无界预取
     */
    @Override
    public void onSubscribe(Flow.Subscription value) {
        subscription = value;
        value.request(1);
    }

    /**
     * @param buffers 网络字节批；超过8MiB立即取消，不保留或回显远端正文
     */
    @Override
    public void onNext(List<ByteBuffer> buffers) {
        for (ByteBuffer buffer : buffers) {
            if ((long) bytes.size() + buffer.remaining() > maximum) {
                subscription.cancel();
                result.completeExceptionally(new java.io.IOException("GitLab响应超出单包范围"));
                return;
            }
            byte[] part = new byte[buffer.remaining()];
            buffer.get(part);
            bytes.write(part, 0, part.length);
        }
        subscription.request(1);
    }

    /**
     * @param error 网络失败；只向内部future传播，不展示不可信内容
     */
    @Override
    public void onError(Throwable error) {
        result.completeExceptionally(error);
    }

    /** 完整接收后完成；空响应返回空数组，不返回null。 */
    @Override
    public void onComplete() {
        result.complete(bytes.toByteArray());
    }
}
