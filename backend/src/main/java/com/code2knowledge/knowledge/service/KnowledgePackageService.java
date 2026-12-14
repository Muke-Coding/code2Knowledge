package com.code2knowledge.knowledge.service;

import com.code2knowledge.candidate.domain.entity.CandidateDO;
import com.code2knowledge.candidate.service.CandidateContentService;
import com.code2knowledge.knowledge.domain.entity.KnowledgeEntryDO;
import com.code2knowledge.knowledge.exception.KnowledgeBuildException;
import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.dataformat.yaml.YAMLFactory;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 固定2.0知识包投影；只索引结构化业务/图/映射，证据字段与围栏代码独立保存，Markdown按章节投影，文件阅读复用相同证据隔离。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class KnowledgePackageService {
    /** 原包完整性和白名单资产读取，IO不置于数据库事务。 */
    private final CandidateContentService contents;

    /** 已校验清单和结构化业务数据JSON编码器。 */
    private final ObjectMapper json;

    /** 允许进入业务索引的已知顶层数组；维护配置和ontology不产生事实。 */
    private static final Set<String> SECTIONS =
            new HashSet<>(
                    Arrays.asList(
                            "concepts",
                            "capabilities",
                            "rules",
                            "flows",
                            "claims",
                            "terms",
                            "glossary",
                            "nodes",
                            "edges",
                            "capability_mappings",
                            "rule_mappings",
                            "flow_mappings",
                            "entry_points"));

    /** 所有嵌套深度均隔离这些证据字段，不能从摘要、关系或映射间接回流。 */
    private static final Set<String> EVIDENCE_FIELDS =
            new HashSet<>(
                    Arrays.asList(
                            "evidence",
                            "snippet",
                            "snippets",
                            "code",
                            "source_code",
                            "excerpt",
                            "excerpts",
                            "raw",
                            "raw_content",
                            "prompt"));

    /**
     * @param path 不可变清单内路径，不接受绝对路径或目录穿越
     * @return 是否为已发布知识可浏览文件；运行原料和证据目录不开放
     */
    public boolean readableFile(String path) {
        return path != null
                && !path.contains("..")
                && !path.contains("\\")
                && (path.startsWith("domains/")
                        || path.startsWith("mappings/")
                        || path.startsWith("graph/curated/")
                        || path.startsWith("ontology/"))
                && (path.endsWith(".md")
                        || path.endsWith(".yaml")
                        || path.endsWith(".yml")
                        || path.endsWith(".json"));
    }

    /**
     * @param candidate 发布成员绑定的不可变候选，调用方须在IO前后检查知识ACL
     * @param path 已在清单中的知识文件相对路径
     * @return 剥离证据的知识正文；结构化文件重新编码为JSON，JSON也是有效YAML
     * @throws Exception 对象完整性失败或内容无法安全投影时拒绝，不回退原文
     */
    public String publishedFile(CandidateDO candidate, String path) throws Exception {
        if (!readableFile(path)) throw new IllegalArgumentException("知识文件不可读取");
        String content = contents.read(candidate, path).getContent();
        return publishedContent(path, content);
    }

    /**
     * @param candidate 已由固定发布快照绑定的候选，不为空
     * @return 白名单知识文件投影；每包只下载解压一次，不含证据正文；空包为空映射
     * @throws Exception 对象完整性或任一投影失败时整包拒绝；调用方负责IO前后授权，无长事务
     */
    public Map<String, String> publishedFiles(CandidateDO candidate) throws Exception {
        Set<String> paths = new java.util.LinkedHashSet<>();
        for (JsonNode asset : json.readTree(candidate.getReport()).path("assets")) {
            String path = asset.path("path").asText();
            if (readableFile(path) && !paths.add(path))
                throw new IllegalArgumentException("文件清单重复");
        }
        Map<String, com.code2knowledge.candidate.domain.vo.CandidateContentVO> files =
                contents.readMany(candidate, paths);
        Map<String, String> result = new java.util.LinkedHashMap<>();
        for (String path : paths)
            result.put(path, publishedContent(path, files.get(path).getContent()));
        return result;
    }

    /**
     * @return 与4MiB资产字节预算一致的YAML字符预算，保留SnakeYAML默认别名与深度防护
     */
    private org.yaml.snakeyaml.LoaderOptions knowledgeYamlOptions() {
        org.yaml.snakeyaml.LoaderOptions options = new org.yaml.snakeyaml.LoaderOptions();
        options.setCodePointLimit(4194304);
        return options;
    }

    /**
     * @param path 已核白名单文件相对路径
     * @param content 已核完整性的UTF8原文，不为空
     * @return 与单文件在线阅读完全相同的证据隔离投影
     * @throws Exception 结构损坏或无法安全剥离证据时拒绝
     */
    private String publishedContent(String path, String content) throws Exception {
        ObjectNode evidence = json.createObjectNode();
        if (path.endsWith(".md")) {
            content = content.replaceFirst("(?s)\\A---\\r?\\n.*?\\r?\\n---(?:\\r?\\n|$)", "");
            return publicNode(json.getNodeFactory().textNode(content), evidence, "document", 0)
                    .asText()
                    .replaceAll("(?s)<[^>]*>", " ")
                    .replaceAll("!\\[[^\\]]*\\]\\([^)]*\\)", "");
        }
        ObjectMapper parser =
                new ObjectMapper(
                        YAMLFactory.builder()
                                .loaderOptions(knowledgeYamlOptions())
                                .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                                .streamReadConstraints(
                                        StreamReadConstraints.builder()
                                                .maxNestingDepth(32)
                                                .maxStringLength(4194304)
                                                .build())
                                .build());
        JsonNode root = parser.readTree(content);
        if (root == null) throw new IllegalArgumentException("知识文件为空");
        return json.writerWithDefaultPrettyPrinter()
                .writeValueAsString(publicNode(root, evidence, "file", 0));
    }

    /**
     * @param candidate 已由发布记录绑定的不可变候选
     * @param release 本次发布UUID
     * @return 全部有界业务条目，证据分列
     * @throws Exception 损坏、未知版本、无业务条目或身份冲突时整次失败；完全相同入口去重，不激活部分内容
     */
    public List<KnowledgeEntryDO> build(CandidateDO candidate, String release) throws Exception {
        YAMLFactory factory =
                YAMLFactory.builder()
                        .loaderOptions(knowledgeYamlOptions())
                        .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
                        .streamReadConstraints(
                                StreamReadConstraints.builder()
                                        .maxNestingDepth(32)
                                        .maxStringLength(4194304)
                                        .build())
                        .build();
        ObjectMapper yaml = new ObjectMapper(factory);
        List<KnowledgeEntryDO> result = new ArrayList<>();
        Map<String, JsonNode> keys = new HashMap<>();
        JsonNode report = json.readTree(candidate.getReport());
        for (JsonNode asset : report.path("assets")) {
            String path = asset.path("path").asText();
            if (path.endsWith(".md") && path.startsWith("domains/")) {
                markdown(candidate, release, path, result, yaml);
                continue;
            }
            if (!(path.startsWith("domains/")
                    || path.startsWith("graph/curated/")
                    || path.startsWith("mappings/"))) continue;
            if (!(path.endsWith(".yaml") || path.endsWith(".yml"))) continue;
            JsonNode root;
            try {
                root = yaml.readTree(contents.read(candidate, path).getContent());
            } catch (Exception failure) {
                throw problem("ASSET_READ_FAILED", path, "资产读取或结构解析失败，请检查原包完整性");
            }
            if (root == null || !"2.0".equals(root.path("meta").path("schema_version").asText()))
                throw problem("SCHEMA_UNSUPPORTED", path, "仅支持2.0结构版本");
            Iterator<Map.Entry<String, JsonNode>> fields = root.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> section = fields.next();
                if (!SECTIONS.contains(section.getKey()) || !section.getValue().isArray()) continue;
                int index = 0;
                for (JsonNode item : section.getValue()) {
                    if (!item.isObject()) throw problem("ENTRY_INVALID", path, "业务条目必须为对象");
                    String location = path + "#" + section.getKey() + "[" + (index + 1) + "]";
                    String id = identity(section.getKey(), item, index);
                    String key = path + "#" + section.getKey() + ":" + id;
                    if (id.length() > 300 || key.length() > 500)
                        throw problem("ENTRY_KEY_TOO_LONG", location, "条目标识过长，请缩短标识后重新导入");
                    JsonNode previous = keys.putIfAbsent(key, item);
                    if (previous != null) {
                        if ("entry_points".equals(section.getKey()) && previous.equals(item)) {
                            index++;
                            continue;
                        }
                        throw problem("ENTRY_CONFLICT", location, "条目标识重复或相同入口关联内容冲突");
                    }
                    if (result.size() >= 2000)
                        throw problem("ENTRY_COUNT_EXCEEDED", location, "结构化索引条目超过当前发布容量");
                    ObjectNode protectedFields = json.createObjectNode();
                    JsonNode body;
                    JsonNode metadata;
                    try {
                        body = publicNode(item, protectedFields, "item", 0);
                        metadata = publicNode(root.path("meta"), protectedFields, "meta", 0);
                    } catch (IllegalArgumentException failure) {
                        throw problem("ENTRY_CONTENT_INVALID", location, "条目层级过深或证据围栏未闭合");
                    }
                    String title = body.path("name").asText(body.path("desc").asText(id));
                    if (title.length() > 500) title = title.substring(0, 500);
                    ObjectNode projection = json.createObjectNode();
                    projection.set("item", body);
                    projection.set("source_meta", metadata);
                    KnowledgeEntryDO entry = new KnowledgeEntryDO();
                    entry.setReleaseId(release);
                    entry.setEntryKey(key);
                    entry.setKnowledgeId(id);
                    entry.setKind(section.getKey());
                    entry.setTitle(title);
                    entry.setAssetPath(path);
                    entry.setBody(json.writeValueAsString(projection));
                    entry.setEvidence(json.writeValueAsString(protectedFields));
                    entry.setSearchText(title + "\n" + KnowledgeTextService.project(body));
                    entry.setContentHash(KnowledgeTextService.hash(entry.getSearchText()));
                    result.add(entry);
                    index++;
                }
            }
        }
        if (result.isEmpty()) throw problem("ENTRIES_MISSING", "", "缺少可发布的结构化业务条目");
        return result;
    }

    /**
     * @param candidate 已校验的候选元数据
     * @param release 当前发布UUID
     * @param path 包内Markdown路径，已在不可变清单中
     * @param result 业务条目输出，不修改原文；每块保留章节定位
     * @param yaml 限制嵌套深度并拒绝重复键的契约解析器
     * @throws Exception 读取失败、代码围栏损坏或JSON序列化失败
     */
    private void markdown(
            CandidateDO candidate,
            String release,
            String path,
            List<KnowledgeEntryDO> result,
            ObjectMapper yaml)
            throws Exception {
        String content;
        try {
            content = contents.read(candidate, path).getContent();
        } catch (Exception failure) {
            throw problem("ASSET_READ_FAILED", path, "文档读取失败，请检查原包完整性");
        }
        // 仅将契约允许的溯源字段保留到公开投影；头部不进入正文与向量化文本。
        ObjectNode metadata = json.createObjectNode();
        java.util.regex.Matcher frontMatter =
                java.util.regex.Pattern.compile("(?s)\\A---\\r?\\n(.*?)\\r?\\n---(?:\\r?\\n|$)")
                        .matcher(content);
        if (frontMatter.find()) {
            JsonNode header = yaml.readTree(frontMatter.group(1));
            if (header != null && header.isObject()) {
                for (String field :
                        Arrays.asList("schema_version", "generated_at", "review_status")) {
                    if (header.path(field).isValueNode()) metadata.set(field, header.path(field));
                }
                if (header.path("sources").isArray()) {
                    ArrayNode sources = metadata.putArray("sources");
                    for (JsonNode source : header.path("sources")) {
                        ObjectNode allowed = json.createObjectNode();
                        for (String field :
                                Arrays.asList("kind", "repository", "commit", "worktree_status")) {
                            if (source.path(field).isValueNode())
                                allowed.set(field, source.path(field));
                        }
                        if (!allowed.isEmpty()) sources.add(allowed);
                    }
                }
            }
        }
        content = content.replaceFirst("(?s)\\A---\\r?\\n.*?\\r?\\n---(?:\\r?\\n|$)", "");
        ObjectNode evidence = json.createObjectNode();
        String cleaned;
        try {
            cleaned =
                    publicNode(json.getNodeFactory().textNode(content), evidence, "document", 0)
                            .asText();
        } catch (IllegalArgumentException failure) {
            throw problem("ENTRY_CONTENT_INVALID", path, "文档证据围栏未闭合");
        }
        // 正文中的HTML和图片不参与检索；围栏证据仅存独立证据列，不送嵌入服务。
        cleaned =
                cleaned.replaceAll("(?s)<[^>]*>", " ").replaceAll("!\\[[^\\]]*\\]\\([^)]*\\)", "");
        String heading = path;
        StringBuilder section = new StringBuilder();
        int sequence = 0;
        for (String line : (cleaned + "\n# ").split("\n", -1)) {
            if (line.matches("^#{1,6} .*")) {
                if (section.length() > 0)
                    sequence =
                            documentChunks(
                                    release,
                                    path,
                                    heading,
                                    section.toString(),
                                    sequence,
                                    evidence,
                                    metadata,
                                    result);
                heading = line.replaceFirst("^#{1,6} +", "").trim();
                section.setLength(0);
            } else section.append(line).append('\n');
        }
        if (section.length() > 0)
            documentChunks(
                    release,
                    path,
                    heading,
                    section.toString(),
                    sequence,
                    evidence,
                    metadata,
                    result);
    }

    /**
     * @param release 发布UUID
     * @param path 原文路径
     * @param heading 当前章节标题
     * @param text 无围栏证据的章节正文
     * @param sequence 前面文档块数量，作为稳定章节内定位
     * @param evidence 仅由独立证据权限读取的围栏正文
     * @param metadata 白名单公开溯源元数据，缺失时为空对象，不补造来源
     * @param result 发布条目累积器
     * @return 新的文档块数量；空章节不增加
     * @throws Exception JSON序列化失败时拒绝整次发布
     */
    private int documentChunks(
            String release,
            String path,
            String heading,
            String text,
            int sequence,
            ObjectNode evidence,
            ObjectNode metadata,
            List<KnowledgeEntryDO> result)
            throws Exception {
        int start = 0;
        while (start < text.length()) {
            int end =
                    text.offsetByCodePoints(
                            start, Math.min(1600, text.codePointCount(start, text.length())));
            if (end < text.length()) {
                int boundary = text.lastIndexOf("\n\n", end);
                if (boundary > start + (end - start) / 2) end = boundary + 2;
            }
            String chunk = text.substring(start, end).trim();
            start = end;
            if (chunk.isEmpty()) continue;
            KnowledgeEntryDO entry = new KnowledgeEntryDO();
            entry.setReleaseId(release);
            entry.setEntryKey(path + "#document:" + sequence);
            entry.setKnowledgeId("document:" + KnowledgeTextService.hash(path) + ":" + sequence++);
            entry.setKind("documents");
            entry.setTitle(heading.length() > 500 ? heading.substring(0, 500) : heading);
            entry.setAssetPath(path);
            ObjectNode body = json.createObjectNode();
            ObjectNode item = body.putObject("item");
            item.put("name", entry.getTitle());
            item.put("content", chunk);
            body.set("source_meta", metadata);
            entry.setBody(json.writeValueAsString(body));
            entry.setEvidence(json.writeValueAsString(evidence));
            entry.setSearchText(entry.getTitle() + "\n" + chunk);
            entry.setContentHash(KnowledgeTextService.hash(entry.getSearchText()));
            result.add(entry);
        }
        return sequence;
    }

    /**
     * @param section 已识别顶层业务类别
     * @param item 当前对象，不为空
     * @param index 对象原始位置，从0开始，仅作为无标识对象的兼容定位
     * @return 稳定标识；入口无独立ID时以业务引用与代码定位的规范化摘要区分多入口
     * @throws Exception 标准摘要算法或JSON编码不可用时拒绝构建
     */
    private String identity(String section, JsonNode item, int index) throws Exception {
        String explicit = item.path("id").asText();
        if (!explicit.isEmpty()) return explicit;
        if ("entry_points".equals(section)) {
            ObjectNode identity = json.createObjectNode();
            for (String field :
                    Arrays.asList(
                            "capability_id",
                            "rule_id",
                            "flow_id",
                            "node_id",
                            "repository",
                            "path",
                            "file",
                            "symbol",
                            "line",
                            "line_start",
                            "line_end",
                            "location")) {
                if (item.has(field)) identity.set(field, item.get(field));
            }
            if (!identity.has("node_id")
                    && !identity.has("path")
                    && !identity.has("file")
                    && !identity.has("location"))
                throw new KnowledgeBuildException(
                        "ENTRY_LOCATION_MISSING",
                        "entry_points[" + (index + 1) + "]",
                        "入口缺少代码节点或定位信息");
            byte[] digest =
                    MessageDigest.getInstance("SHA-256")
                            .digest(json.writeValueAsBytes(canonical(identity)));
            StringBuilder encoded = new StringBuilder();
            for (byte value : digest) encoded.append(String.format("%02x", value & 255));
            return "entry:" + encoded;
        }
        for (String field : Arrays.asList("capability_id", "rule_id", "flow_id", "node_id"))
            if (item.path(field).isTextual()) return item.path(field).asText();
        return section + ":" + index;
    }

    /**
     * @param value 入口身份的JSON片段，不为空
     * @return 递归排序对象字段的副本；数组顺序保持契约原义，不读取证据正文
     */
    private JsonNode canonical(JsonNode value) {
        if (value.isObject()) {
            Map<String, JsonNode> sorted = new TreeMap<>();
            value.fields().forEachRemaining(field -> sorted.put(field.getKey(), field.getValue()));
            ObjectNode result = json.createObjectNode();
            for (Map.Entry<String, JsonNode> field : sorted.entrySet())
                result.set(field.getKey(), canonical(field.getValue()));
            return result;
        }
        if (value.isArray()) {
            ArrayNode result = json.createArrayNode();
            for (JsonNode child : value) result.add(canonical(child));
            return result;
        }
        return value;
    }

    /**
     * @param code 固定错误码，不包含包内值
     * @param location 不可信资产位置，只允许路径及索引字符
     * @param reason 固定中文原因
     * @return 可持久化的安全业务错误，非法位置仅显示通用定位
     */
    private KnowledgeBuildException problem(String code, String location, String reason) {
        String safe =
                location.length() <= 200 && location.matches("[a-zA-Z0-9_./#\\[\\]:-]+")
                        ? location
                        : "知识资产";
        return new KnowledgeBuildException(code, safe, reason);
    }

    /**
     * @param value 包内不可信结构
     * @param evidence 独立证据累积，不进入业务正文
     * @param path 当前结构路径
     * @param depth 当前深度，从0开始
     * @return 移除证据和围栏的副本，不修改不可变原包
     * @throws IllegalArgumentException 深度超过32或围栏未闭合时拒绝发布
     */
    private JsonNode publicNode(JsonNode value, ObjectNode evidence, String path, int depth) {
        if (depth > 32) throw new IllegalArgumentException("知识层级超限");
        if (value.isObject()) {
            ObjectNode result = json.createObjectNode();
            Iterator<Map.Entry<String, JsonNode>> fields = value.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                if (EVIDENCE_FIELDS.contains(field.getKey().toLowerCase(java.util.Locale.ROOT)))
                    evidence.set(path + "." + field.getKey(), field.getValue());
                else
                    result.set(
                            field.getKey(),
                            publicNode(
                                    field.getValue(),
                                    evidence,
                                    path + "." + field.getKey(),
                                    depth + 1));
            }
            return result;
        }
        if (value.isArray()) {
            ArrayNode result = json.createArrayNode();
            int index = 0;
            for (JsonNode child : value)
                result.add(publicNode(child, evidence, path + "[" + index++ + "]", depth + 1));
            return result;
        }
        if (value.isTextual()
                && (value.asText().contains("```") || value.asText().contains("~~~"))) {
            String text = value.asText();
            evidence.put(path, text);
            text = text.replaceAll("(?s)```.*?```|~~~.*?~~~", "[证据片段需另行授权]");
            if (text.contains("```") || text.contains("~~~"))
                throw new IllegalArgumentException("未闭合证据围栏");
            return json.getNodeFactory().textNode(text);
        }
        return value.deepCopy();
    }
}
