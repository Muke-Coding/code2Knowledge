package com.code2knowledge.task.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import com.code2knowledge.task.domain.dto.AnalysisSourceDTO;
import java.util.Collections;
import org.junit.jupiter.api.Test;

/** 任务输入错误须定位真实缺失项，不能再次将资料、仓库和业务范围混为一句通用提示。 */
class AnalysisValidationTest {
    @Test
    void reportsMissingRepositoryAndExplicitDocumentChoiceSeparately() {
        IdentityService identity = mock(IdentityService.class);
        when(identity.require(anyString())).thenReturn(new AccountDO());
        AnalysisService service =
                new AnalysisService(null, null, null, identity, null, null, null, null, null, null);
        AnalysisCreateDTO input = new AnalysisCreateDTO();
        assertEquals(
                "请至少选择一个代码仓库",
                assertThrows(ApiException.class, () -> service.create(input)).getMessage());
        input.setSources(Collections.singletonList(new AnalysisSourceDTO()));
        assertEquals(
                "请选择添加资料或仅代码",
                assertThrows(ApiException.class, () -> service.create(input)).getMessage());
        verify(identity, times(2)).require("analysis.create");
        verify(identity, times(2)).require("source.analyze");
    }
}
