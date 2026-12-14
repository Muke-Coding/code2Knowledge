package com.code2knowledge.gitlab.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.gitlab.domain.entity.GitLabBindingDO;
import com.fasterxml.jackson.databind.*;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.*;
import java.util.zip.*;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 固定GitLab API适配；白名单实例、禁止重定向，不clone或执行仓库内容，沿用既有单包契约。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class GitLabClient {
    /** 部署白名单和私有凭证读取。 */
    private final GitLabProfiles profiles;

    /** 固定JSON编码器。 */
    private final ObjectMapper json;

    /** 固定连接超时及禁止重定向，HTTPS使用JVM证书信任。 */
    private final HttpClient http =
            HttpClient.newBuilder()
                    .connectTimeout(Duration.ofSeconds(10))
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .build();

    /**
     * @param value 单个URL参数
     * @return UTF8百分号编码，不作为路径结构
     */
    private String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    /**
     * @param b 已授权关联
     * @param method GET或POST
     * @param path 固定项目内API后缀
     * @param payload POST结构，GET为空
     * @return 最多8MiB字节
     * @throws Exception 网络及HTTP失败只返回脱敏业务错误
     */
    private byte[] request(GitLabBindingDO b, String method, String path, JsonNode payload)
            throws Exception {
        java.util.concurrent.CompletableFuture<HttpResponse<byte[]>> pending = null;
        try {
            JsonNode profile = profiles.get(b.getTenantId(), b.getProfileId());
            HttpRequest.Builder builder =
                    HttpRequest.newBuilder(
                                    URI.create(
                                            profile.path("url").asText()
                                                    + "/api/v4/projects/"
                                                    + b.getProjectId()
                                                    + path))
                            .timeout(Duration.ofSeconds(30))
                            .header("PRIVATE-TOKEN", profiles.token(profile))
                            .header("Accept", "application/json");
            builder.method(
                    method,
                    payload == null
                            ? HttpRequest.BodyPublishers.noBody()
                            : HttpRequest.BodyPublishers.ofByteArray(
                                    json.writeValueAsBytes(payload)));
            if (payload != null) builder.header("Content-Type", "application/json");
            pending =
                    http.sendAsync(
                            builder.build(),
                            info ->
                                    new GitLabResponseBody(
                                            path.endsWith("/raw") ? 4194304 : 8388608));
            HttpResponse<byte[]> response = pending.get(30, java.util.concurrent.TimeUnit.SECONDS);
            int status = response.statusCode();
            if (status < 200 || status >= 300)
                throw new ApiException(
                        status == 404 ? 404 : status == 400 || status == 409 ? 409 : 502,
                        "GITLAB_REQUEST_FAILED",
                        status == 401 || status == 403
                                ? "GitLab凭证无效或项目权限不足，请联系部署管理员"
                                : status == 404
                                        ? "GitLab项目、分支或目录不存在"
                                        : status == 400 || status == 409
                                                ? "GitLab分支或文件已变化，请检查远端；不会强制覆盖"
                                                : "GitLab请求失败，请检查连接与服务状态");
            return response.body();
        } catch (ApiException failure) {
            throw failure;
        } catch (InterruptedException failure) {
            Thread.currentThread().interrupt();
            throw new ApiException(502, "GITLAB_UNAVAILABLE", "GitLab请求被中断，可重试");
        } catch (Exception failure) {
            throw new ApiException(502, "GITLAB_UNAVAILABLE", "GitLab连接、响应或凭证文件不可用，请联系部署管理员");
        } finally {
            if (pending != null && !pending.isDone()) pending.cancel(true);
        }
    }

    /**
     * @param b 已授权关联
     * @param ref 分支或完整commit
     * @return 固定完整commit
     * @throws Exception 不存在或响应无效
     */
    public String commit(GitLabBindingDO b, String ref) throws Exception {
        String id =
                json.readTree(request(b, "GET", "/repository/commits/" + encode(ref), null))
                        .path("id")
                        .asText();
        if (!id.matches("[a-f0-9]{40}|[a-f0-9]{64}"))
            throw new ApiException(502, "GITLAB_INVALID_RESPONSE", "GitLab提交响应不完整");
        return id;
    }

    /**
     * @param b 已授权配置，目录仅作为扫描边界
     * @param commit 固定提交，不随分支推进改变
     * @param page 从1开始的目录页码，每页100项
     * @return 本页发现的知识根和下一页；只读取目录元数据，不下载源码或知识正文
     * @throws Exception HTTP、响应或路径越界时固定拒绝，链接不作为知识根
     */
    public Map<String, Object> scan(GitLabBindingDO b, String commit, int page) throws Exception {
        if (page < 1) throw new ApiException(400, "INVALID_GITLAB_PAGE", "扫描页码无效");
        JsonNode rows =
                json.readTree(
                        request(
                                b,
                                "GET",
                                "/repository/tree?recursive=true&per_page=100&page="
                                        + page
                                        + "&ref="
                                        + encode(commit)
                                        + "&path="
                                        + encode(b.getDirectory()),
                                null));
        if (!rows.isArray() || rows.size() > 100)
            throw new ApiException(502, "GITLAB_INVALID_RESPONSE", "GitLab目录响应不完整");
        Set<String> directories = new TreeSet<>();
        String prefix = b.getDirectory().isEmpty() ? "" : b.getDirectory() + "/";
        for (JsonNode row : rows) {
            String path = row.path("path").asText();
            if (!path.startsWith(prefix))
                throw new ApiException(502, "GITLAB_INVALID_PATH", "GitLab扫描目录越界");
            if ("tree".equals(row.path("type").asText()) && path.endsWith("/ontology")) {
                directories.add(path.substring(0, path.length() - 9));
            } else if ("tree".equals(row.path("type").asText()) && "ontology".equals(path)) {
                directories.add("");
            } else if ("blob".equals(row.path("type").asText())
                    && "100644".equals(row.path("mode").asText())) {
                // 某些代理只投影blob目录项，仍可依据ontology路径发现根，正文完整性留给共享校验器。
                int offset = path.indexOf("/ontology/");
                if (offset >= 0) directories.add(path.substring(0, offset));
                else if (path.startsWith("ontology/")) directories.add("");
            }
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("directories", directories);
        result.put("nextPage", rows.size() == 100 ? page + 1 : 0);
        return result;
    }

    /**
     * @param b 已授权关联
     * @param commit 固定commit
     * @return 已排序知识文件和blob摘要；目录外文件不读取
     * @throws Exception 链接、路径或单包契约不合法
     */
    public Map<String, String> tree(GitLabBindingDO b, String commit) throws Exception {
        Map<String, String> result = new TreeMap<>();
        String prefix = b.getDirectory().isEmpty() ? "" : b.getDirectory() + "/";
        for (int page = 1; ; page++) {
            if (page > 64) throw new ApiException(422, "GITLAB_PACKAGE_LIMIT", "请将知识包放在独立目录内");
            JsonNode rows =
                    json.readTree(
                            request(
                                    b,
                                    "GET",
                                    "/repository/tree?recursive=true&per_page=100&page="
                                            + page
                                            + "&ref="
                                            + encode(commit)
                                            + "&path="
                                            + encode(b.getDirectory()),
                                    null));
            if (!rows.isArray())
                throw new ApiException(502, "GITLAB_INVALID_RESPONSE", "GitLab目录响应不完整");
            for (JsonNode row : rows) {
                if ("tree".equals(row.path("type").asText())) continue;
                String absolute = row.path("path").asText();
                if (!absolute.startsWith(prefix))
                    throw new ApiException(422, "GITLAB_INVALID_PATH", "GitLab目录包含越界文件");
                String relative = absolute.substring(prefix.length());
                if (!"blob".equals(row.path("type").asText())
                        || !"100644".equals(row.path("mode").asText()))
                    throw new ApiException(422, "GITLAB_INVALID_PATH", "目录包含链接或非知识文件，请选择专用知识目录");
                // 目录中README等非知识文件只取名称，不读取正文或纳入回写删除。
                if (!safePath(relative)) continue;
                String hash = row.path("id").asText();
                if (!hash.matches("[a-f0-9]{40}|[a-f0-9]{64}")
                        || result.put(relative, hash) != null
                        || result.size() > 256)
                    throw new ApiException(422, "GITLAB_PACKAGE_LIMIT", "目录文件重复或超出当前单包契约");
            }
            if (rows.size() < 100) break;
        }
        return result;
    }

    /**
     * @param path 知识根内相对文件名
     * @return 是否为可接收知识资产，最终仍由共享内核校验
     */
    public boolean safePath(String path) {
        return path != null
                && path.length() <= 512
                && !path.contains("\\")
                && !path.contains(":")
                && path.chars().noneMatch(c -> c < 32 || c == 127)
                && Arrays.stream(path.split("/", -1))
                        .noneMatch(p -> p.isEmpty() || p.equals(".") || p.equals(".."))
                && path.matches(
                        "(?:ontology|domains|graph|mappings|rules)/.+\\.(?:json|yaml|yml|md)");
    }

    /**
     * @param b 已授权关联
     * @param commit 固定commit
     * @return 时间固定的稳定ZIP，不落盘
     * @throws Exception 读取或既有单包范围失败
     */
    public byte[] archive(GitLabBindingDO b, String commit) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        Map<String, String> files = tree(b, commit);
        if (files.isEmpty()) throw new ApiException(422, "GITLAB_EMPTY", "知识目录为空");
        Map<String, byte[]> data = blobs(b, files);
        try (ZipOutputStream zip = new ZipOutputStream(output)) {
            for (Map.Entry<String, byte[]> file : data.entrySet()) {
                ZipEntry entry = new ZipEntry(file.getKey());
                entry.setTime(0);
                zip.putNextEntry(entry);
                zip.write(file.getValue());
                zip.closeEntry();
            }
        }
        return output.toByteArray();
    }

    /**
     * 固定四路分批读取，避免逐文件串行内网延迟，也避免一次排入全部文件占满内存。
     *
     * @param b 已授权企业关联
     * @param hashes 已固定commit的路径和blob摘要
     * @return 路径有序的完整知识字节，沿用原单包8MiB解包契约
     * @throws Exception 网络或单包范围失败，finally取消剩余读取，不返回部分包
     */
    private Map<String, byte[]> blobs(GitLabBindingDO b, Map<String, String> hashes)
            throws Exception {
        java.util.concurrent.ExecutorService pool =
                java.util.concurrent.Executors.newFixedThreadPool(4);
        Map<String, byte[]> result = new TreeMap<>();
        int total = 0;
        List<Map.Entry<String, String>> entries = new ArrayList<>(hashes.entrySet());
        try {
            for (int offset = 0; offset < entries.size(); offset += 4) {
                List<java.util.concurrent.Future<byte[]>> pending = new ArrayList<>();
                for (int i = offset; i < Math.min(offset + 4, entries.size()); i++) {
                    String hash = entries.get(i).getValue();
                    pending.add(
                            pool.submit(
                                    () ->
                                            request(
                                                    b,
                                                    "GET",
                                                    "/repository/blobs/" + hash + "/raw",
                                                    null)));
                }
                for (int i = 0; i < pending.size(); i++) {
                    byte[] bytes;
                    try {
                        bytes = pending.get(i).get();
                    } catch (java.util.concurrent.ExecutionException error) {
                        if (error.getCause() instanceof ApiException)
                            throw (ApiException) error.getCause();
                        throw new ApiException(502, "GITLAB_UNAVAILABLE", "GitLab知识读取失败，可重试");
                    }
                    total += bytes.length;
                    if (total > 8388608)
                        throw new ApiException(422, "GITLAB_PACKAGE_LIMIT", "知识包超过当前单包契约，请按业务包拆分");
                    result.put(entries.get(offset + i).getKey(), bytes);
                }
            }
            return result;
        } finally {
            pool.shutdownNow();
        }
    }

    /**
     * @param source 已授权关联，仅作知识根目录，回写不会修改原关联
     * @param packageId 稳定包UUID，隔离其他包与基线文件
     * @param branch 平台生成的独立分支
     * @param base 固定基线commit
     * @param files 已校验完整知识包
     * @return 已确认commit；已有分支必须完全一致
     * @throws Exception 权限或冲突失败，不强制覆盖
     */
    public String write(
            GitLabBindingDO source,
            String branch,
            String base,
            Map<String, String> files,
            String packageId)
            throws Exception {
        if (packageId == null
                || !packageId.matches(
                        "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"))
            throw new ApiException(400, "INVALID_GITLAB_PACKAGE", "请选择稳定知识包");
        // 每包独立目录，不能让一个包的完整替换删掉同集合其他包或已有Skill目录。
        GitLabBindingDO b = new GitLabBindingDO();
        b.setTenantId(source.getTenantId());
        b.setProfileId(source.getProfileId());
        b.setProjectId(source.getProjectId());
        b.setBranch(source.getBranch());
        b.setDirectory(
                (source.getDirectory().isEmpty() ? "" : source.getDirectory() + "/")
                        + "packages/"
                        + packageId);
        if (!profiles.get(b.getTenantId(), b.getProfileId()).path("writeEnabled").asBoolean())
            throw new ApiException(403, "GITLAB_READ_ONLY", "当前连接仅允许读取，未启用回写");
        String existing = null;
        try {
            existing = commit(b, branch);
        } catch (ApiException failure) {
            if (failure.getStatus() != 404) throw failure;
        }
        if (existing != null) {
            Map<String, String> hashes = tree(b, existing);
            if (!hashes.keySet().equals(files.keySet()))
                throw new ApiException(409, "GITLAB_BRANCH_CONFLICT", "回写分支已变化，不会覆盖");
            Map<String, byte[]> existingFiles = blobs(b, hashes);
            for (Map.Entry<String, String> file : files.entrySet())
                if (!Arrays.equals(
                        existingFiles.get(file.getKey()),
                        file.getValue().getBytes(StandardCharsets.UTF_8)))
                    throw new ApiException(409, "GITLAB_BRANCH_CONFLICT", "回写分支内容已变化，不会覆盖");
            return existing;
        }
        Map<String, String> old;
        try {
            old = tree(b, base);
        } catch (ApiException failure) {
            if (failure.getStatus() != 404 || b.getDirectory().isEmpty()) throw failure;
            old = new TreeMap<>();
        }
        Map<String, byte[]> previous = blobs(b, old);
        com.fasterxml.jackson.databind.node.ObjectNode body = json.createObjectNode();
        body.put("branch", branch);
        body.put("start_sha", base);
        body.put("commit_message", "Code2Knowledge published knowledge " + branch);
        com.fasterxml.jackson.databind.node.ArrayNode actions = body.putArray("actions");
        String prefix = b.getDirectory().isEmpty() ? "" : b.getDirectory() + "/";
        for (Map.Entry<String, String> file : files.entrySet()) {
            if (!safePath(file.getKey()))
                throw new ApiException(422, "GITLAB_INVALID_PATH", "产物包含非知识路径");
            if (Arrays.equals(
                    previous.get(file.getKey()), file.getValue().getBytes(StandardCharsets.UTF_8)))
                continue;
            actions.addObject()
                    .put("action", old.containsKey(file.getKey()) ? "update" : "create")
                    .put("file_path", prefix + file.getKey())
                    .put("encoding", "base64")
                    .put(
                            "content",
                            Base64.getEncoder()
                                    .encodeToString(
                                            file.getValue().getBytes(StandardCharsets.UTF_8)));
        }
        for (String path : old.keySet())
            if (!files.containsKey(path))
                actions.addObject().put("action", "delete").put("file_path", prefix + path);
        if (actions.isEmpty()) {
            // GitLab拒绝空提交；内容相同只从精确基线建立交付分支，仍保留明确版本与回执。
            com.fasterxml.jackson.databind.node.ObjectNode create = json.createObjectNode();
            create.put("branch", branch);
            create.put("ref", base);
            JsonNode created = json.readTree(request(b, "POST", "/repository/branches", create));
            if (!base.equals(created.path("commit").path("id").asText()))
                throw new ApiException(502, "GITLAB_INVALID_RESPONSE", "分支结果未确认，请用相同发布版本重试");
            return base;
        }
        String id =
                json.readTree(request(b, "POST", "/repository/commits", body)).path("id").asText();
        if (!id.matches("[a-f0-9]{40}|[a-f0-9]{64}"))
            throw new ApiException(502, "GITLAB_INVALID_RESPONSE", "提交结果未确认，请用相同发布版本重试");
        return id;
    }
}
