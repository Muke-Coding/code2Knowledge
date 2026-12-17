package com.code2knowledge.candidate.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.domain.vo.CandidateContentVO;
import com.code2knowledge.common.exception.ApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Enumeration;
import lombok.RequiredArgsConstructor;
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry;
import org.apache.commons.compress.archivers.zip.ZipFile;
import org.apache.commons.compress.utils.SeekableInMemoryByteChannel;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 不可变原包文本读取器；无数据库事务/解包落盘/HTML执行，调用方须在IO前后重新授权。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class CandidateContentService {
    /** 原包私有对象端口，不返回公开URL。 */
    private final CandidateObjectStore objects;

    /** 原清单结构化解析，不以HTTP路径直接定位本机文件。 */
    private final ObjectMapper json;

    /**
     * @param candidate 已经授权的内部引用
     * @param path 清单中精确相对路径
     * @return 校验后UTF8正文，不含附加文件
     * @throws Exception 对象不可用/完整性失败503，未知资产404；调用者IO后仍需重查权限
     */
    public CandidateContentVO read(CandidateDO candidate, String path) throws Exception {
        return readMany(candidate, java.util.Collections.singleton(path)).get(path);
    }

    /**
     * @param candidate 已授权不可变候选，不为空
     * @param paths 需要读取的精确清单路径集合，不能为空值；空集合返回空映射
     * @return 每个指定路径的校验后UTF8正文，仅在内存保留本包；对象只下载解压一次
     * @throws Exception 对象、UTF8或完整性失败503，未知资产404；调用方IO前后重查授权，无事务或磁盘解包
     */
    public java.util.Map<String, CandidateContentVO> readMany(
            CandidateDO candidate, java.util.Set<String> paths) throws Exception {
        java.util.Map<String, JsonNode> expected = new java.util.LinkedHashMap<>();
        for (JsonNode asset : json.readTree(candidate.getReport()).path("assets")) {
            String path = asset.path("path").asText();
            if (paths.contains(path) && expected.put(path, asset) != null) throw unavailable();
        }
        if (expected.size() != paths.size()) throw new ApiException(404, "NOT_FOUND", "资产不存在或不可读");
        if (paths.isEmpty()) return java.util.Collections.emptyMap();
        byte[] archive;
        try {
            archive =
                    objects.get(
                            candidate.getTenantId(),
                            candidate.getReviewedObjectId() == null
                                    ? candidate.getId()
                                    : candidate.getReviewedObjectId());
        } catch (Exception error) {
            throw unavailable();
        }
        if (archive.length > 8388608 || !hash(archive).equals(candidate.getArchiveSha256()))
            throw unavailable();
        int entries = 0, total = 0;
        java.util.Map<String, CandidateContentVO> selected = new java.util.LinkedHashMap<>();
        // 与接收端yauzl同读中央目录；沿用单包接收契约的解压边界，防止压缩炸弹，不限制集合包数。
        try (ZipFile zip =
                ZipFile.builder()
                        .setSeekableByteChannel(new SeekableInMemoryByteChannel(archive))
                        .setCharset(Charset.forName("Cp437"))
                        .setUseUnicodeExtraFields(true)
                        .get()) {
            Enumeration<ZipArchiveEntry> assets = zip.getEntries();
            byte[] buffer = new byte[8192];
            while (assets.hasMoreElements()) {
                ZipArchiveEntry entry = assets.nextElement();
                if (++entries > 256) throw unavailable();
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                int count;
                try (InputStream input = zip.getInputStream(entry)) {
                    while ((count = input.read(buffer)) != -1) {
                        total += count;
                        if (output.size() + count > 4194304 || total > 8388608) throw unavailable();
                        output.write(buffer, 0, count);
                    }
                }
                JsonNode asset = expected.get(entry.getName());
                if (asset == null) continue;
                byte[] bytes = output.toByteArray();
                if (selected.containsKey(entry.getName())
                        || entry.isDirectory()
                        || bytes.length != asset.path("bytes").asInt()
                        || !hash(bytes).equals(asset.path("sha256").asText())) throw unavailable();
                String text =
                        StandardCharsets.UTF_8
                                .newDecoder()
                                .onMalformedInput(CodingErrorAction.REPORT)
                                .onUnmappableCharacter(CodingErrorAction.REPORT)
                                .decode(ByteBuffer.wrap(bytes))
                                .toString();
                selected.put(
                        entry.getName(),
                        new CandidateContentVO(entry.getName(), hash(bytes), text));
            }
        } catch (Exception error) {
            throw unavailable();
        }
        if (selected.size() != paths.size()) throw unavailable();
        return selected;
    }

    /**
     * @param bytes 原始字节
     * @return 小写SHA256，不代替授权
     * @throws Exception JVM缺少标准算法
     */
    private String hash(byte[] bytes) throws Exception {
        StringBuilder value = new StringBuilder();
        for (byte item : MessageDigest.getInstance("SHA-256").digest(bytes))
            value.append(String.format("%02x", item & 255));
        return value.toString();
    }

    /**
     * @return 固定安全错误，不暴露原文或对象路径
     */
    private ApiException unavailable() {
        return new ApiException(503, "ARTIFACT_UNAVAILABLE", "候选内容暂不可读取或完整性检查失败");
    }
}
