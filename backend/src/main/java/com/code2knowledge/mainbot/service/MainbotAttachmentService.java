package com.code2knowledge.mainbot.service;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.mainbot.domain.entity.MainbotAttachmentDO;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

/** 附件格式验证；文件名不作为路径，图片按签名校验，文本严格UTF8，拒绝可执行文件和SVG。 */
@Service
@Profile("platform")
public class MainbotAttachmentService {
    /**
     * @param files 显式选择的附件 @return 校验后的私有内容行；单次8MiB是HTTP传输保护，不限制任务时长。 @throws ApiException
     *     空文件、未知格式或无效内容返回400。
     */
    public List<MainbotAttachmentDO> validate(List<MultipartFile> files) {
        List<MainbotAttachmentDO> rows = new ArrayList<>();
        long total = 0;
        if (files == null) return rows;
        for (MultipartFile file : files) {
            if (file.isEmpty() || (total += file.getSize()) > 8 * 1024 * 1024)
                throw new ApiException(400, "MAINBOT_ATTACHMENT_INVALID", "附件不能为空，单次附件合计不能超过8MiB");
            String name = file.getOriginalFilename();
            if (name == null) name = "attachment";
            name = name.replace('\\', '/');
            name = name.substring(name.lastIndexOf('/') + 1).replaceAll("[\\p{Cntrl}]", "_");
            if (name.isBlank() || name.length() > 240)
                throw new ApiException(400, "MAINBOT_ATTACHMENT_INVALID", "附件名称不合法");
            String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            byte[] bytes;
            try {
                bytes = file.getBytes();
            } catch (java.io.IOException e) {
                throw new ApiException(400, "MAINBOT_ATTACHMENT_INVALID", "附件读取失败，请重新选择");
            }
            String mime;
            if (ext.equals("png")
                    && bytes.length >= 8
                    && Arrays.equals(
                            Arrays.copyOf(bytes, 8),
                            new byte[] {(byte) 137, 80, 78, 71, 13, 10, 26, 10}))
                mime = "image/png";
            else if (Set.of("jpg", "jpeg").contains(ext)
                    && bytes.length >= 3
                    && (bytes[0] & 255) == 255
                    && (bytes[1] & 255) == 216
                    && (bytes[2] & 255) == 255) mime = "image/jpeg";
            else if (ext.equals("webp")
                    && bytes.length >= 12
                    && new String(bytes, 0, 4, StandardCharsets.US_ASCII).equals("RIFF")
                    && new String(bytes, 8, 4, StandardCharsets.US_ASCII).equals("WEBP"))
                mime = "image/webp";
            else if (Set.of(
                            "txt",
                            "md",
                            "csv",
                            "json",
                            "yaml",
                            "yml",
                            "xml",
                            "sql",
                            "log",
                            "java",
                            "ts",
                            "tsx",
                            "js",
                            "jsx",
                            "py",
                            "go",
                            "sh",
                            "properties",
                            "ini",
                            "toml",
                            "css",
                            "html")
                    .contains(ext)) {
                try {
                    String text =
                            StandardCharsets.UTF_8
                                    .newDecoder()
                                    .decode(ByteBuffer.wrap(bytes))
                                    .toString();
                    if (text.indexOf(0) >= 0) throw new IllegalArgumentException();
                } catch (Exception e) {
                    throw new ApiException(400, "MAINBOT_ATTACHMENT_INVALID", "文本附件必须为UTF-8编码");
                }
                mime = "text/plain";
            } else if (ext.equals("pdf")
                    && bytes.length >= 5
                    && new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-"))
                mime = "application/pdf";
            else if (Set.of("docx", "xlsx", "pptx").contains(ext)
                    && bytes.length >= 4
                    && bytes[0] == 80
                    && bytes[1] == 75
                    && bytes[2] == 3
                    && bytes[3] == 4) mime = "application/vnd.openxmlformats-officedocument." + ext;
            else
                throw new ApiException(
                        400,
                        "MAINBOT_ATTACHMENT_INVALID",
                        "不支持该附件格式，请选择PNG、JPEG、WebP、文本、PDF或Office文档");
            MainbotAttachmentDO row = new MainbotAttachmentDO();
            row.setId(UUID.randomUUID().toString());
            row.setName(name);
            row.setMimeType(mime);
            row.setSize(bytes.length);
            row.setContent(bytes);
            rows.add(row);
        }
        return rows;
    }
}
