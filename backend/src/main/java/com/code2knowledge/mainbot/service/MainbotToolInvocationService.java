package com.code2knowledge.mainbot.service;

import com.code2knowledge.mainbot.domain.entity.MainbotSessionDO;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

/** 固定领域工具调用边界；失败由上层转换为工具失败异常，越过外层事务回滚后才返回安全协议结果。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class MainbotToolInvocationService {
    /** 真实固定业务工具。 */
    private final MainbotToolService tools;

    /**
     * @param session 当前会话 @param name 工具 @param args 固定参数 @return 只读结果或空提案 @throws Exception
     *     领域访问失败交给外层事务整体回滚。
     */
    public Map<String, Object> invoke(
            MainbotSessionDO session, String name, Map<String, Object> args) throws Exception {
        if (tools.write(name)) {
            tools.validateWrite(session, name, args);
            return Map.of();
        }
        return tools.read(session, name, args);
    }
}
