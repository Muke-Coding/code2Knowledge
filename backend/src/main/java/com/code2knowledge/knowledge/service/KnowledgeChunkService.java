package com.code2knowledge.knowledge.service;

import java.util.ArrayList;
import java.util.List;

/** 发布检索片段投影；接收已排除证据的业务文本，保留段落、标题上下文与原条目引用，不修改发布文件。 */
public final class KnowledgeChunkService {
    /** 单次模型输入的业务正文码点预算；完整条目不限长度，超长段落继续分片。 */
    private static final int BODY_POINTS = 1200;

    /** 禁止实例化无状态分块工具。 */
    private KnowledgeChunkService() {}

    /**
     * @param title 父业务条目的标题，可为null；作为每片上下文，不包含源码定位
     * @param text 完整业务投影，可为null；空白无正文时使用标题
     * @return 按原文顺序的非空片段，正文不截断；无标题及正文返回空列表
     */
    public static List<String> split(String title, String text) {
        String context = title == null ? "" : title.trim();
        // 标题仅作为上下文；正文仍完整保留。避免异常长标题挤占模型输入。
        if (context.codePointCount(0, context.length()) > 200)
            context = context.substring(0, context.offsetByCodePoints(0, 200));
        String prefix = context.isEmpty() ? "" : context + "\n";
        String body = text == null ? "" : text;
        List<String> result = new ArrayList<>();
        StringBuilder pending = new StringBuilder();
        for (String paragraph : body.split("(?<=\n)", -1)) {
            if (paragraph.isEmpty()) continue;
            int cursor = 0;
            while (cursor < paragraph.length()) {
                int available = BODY_POINTS - pending.codePointCount(0, pending.length());
                int count =
                        Math.min(available, paragraph.codePointCount(cursor, paragraph.length()));
                int end = paragraph.offsetByCodePoints(cursor, count);
                pending.append(paragraph, cursor, end);
                cursor = end;
                if (pending.codePointCount(0, pending.length()) == BODY_POINTS) {
                    result.add(prefix + pending);
                    pending.setLength(0);
                }
            }
            // 长条目在完整段落边界优先提交，不把相邻业务步骤机械拼到同一窗口。
            if (pending.codePointCount(0, pending.length()) >= BODY_POINTS / 2) {
                result.add(prefix + pending);
                pending.setLength(0);
            }
        }
        if (pending.length() > 0 && !pending.toString().trim().isEmpty())
            result.add(prefix + pending);
        if (result.isEmpty() && !context.isEmpty()) result.add(context);
        return result;
    }
}
