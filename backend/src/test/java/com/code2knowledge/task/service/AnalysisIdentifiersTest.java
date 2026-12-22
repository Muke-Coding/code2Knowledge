package com.code2knowledge.task.service;

import static org.junit.jupiter.api.Assertions.*;

import com.code2knowledge.task.domain.dto.AnalysisCreateDTO;
import com.code2knowledge.task.domain.dto.AnalysisSourceDTO;
import java.util.Arrays;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 工单内部标识验收：模型非法值、别名碰撞、重复保存和业务配置不被改写。 */
class AnalysisIdentifiersTest {
    @Test
    void repairsInvalidValuesDeterministicallyWithoutChangingBusinessSelection() {
        AnalysisCreateDTO input = new AnalysisCreateDTO();
        String id = UUID.randomUUID().toString();
        input.setSystemId(UUID.randomUUID().toString());
        input.setProduct("商品中心");
        input.setDomain("item_master");
        input.setScope("仅分析商品主数据");
        input.setDocumentsChoice("NONE");
        AnalysisSourceDTO first = source("商品仓库"), second = source(null);
        String reserved =
                "source-"
                        + UUID.nameUUIDFromBytes(
                                first.getSourceId()
                                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        AnalysisSourceDTO third = source(reserved), fourth = source(reserved);
        input.setSources(Arrays.asList(first, second, third, fourth));
        AnalysisIdentifiers.normalize(input, id);
        String product = input.getProduct(), domain = input.getDomain(), alias = first.getAlias();
        assertTrue(product.matches("[a-z0-9]+(?:-[a-z0-9]+)*"));
        assertTrue(domain.matches("[a-z0-9]+(?:-[a-z0-9]+)*"));
        assertEquals(reserved, third.getAlias());
        assertNotEquals(reserved, first.getAlias());
        assertEquals(
                4, input.getSources().stream().map(AnalysisSourceDTO::getAlias).distinct().count());
        AnalysisIdentifiers.normalize(input, id);
        assertEquals(product, input.getProduct());
        assertEquals(domain, input.getDomain());
        assertEquals(alias, first.getAlias());
        assertEquals("仅分析商品主数据", input.getScope());
        assertEquals("NONE", input.getDocumentsChoice());
        assertNull(input.getDeviceId());
        assertEquals("feature/item", first.getBranch());
        assertEquals(Arrays.asList("src/item"), first.getPaths());
    }

    @Test
    void preservesValidIdentifiersAndAllowsIncompleteDrafts() {
        AnalysisCreateDTO input = new AnalysisCreateDTO();
        input.setProduct("item-center");
        input.setDomain("item-master");
        input.setSources(Arrays.asList(source("item_core"), null));
        AnalysisIdentifiers.normalize(input, "draft");
        assertEquals("item-center", input.getProduct());
        assertEquals("item-master", input.getDomain());
        assertEquals("item_core", input.getSources().get(0).getAlias());
        assertNull(input.getSources().get(1));
        assertNull(input.getDocumentsChoice());
        assertNull(AnalysisIdentifiers.normalize(null, "draft"));
    }

    private AnalysisSourceDTO source(String alias) {
        AnalysisSourceDTO source = new AnalysisSourceDTO();
        source.setSourceId(UUID.randomUUID().toString());
        source.setAlias(alias);
        source.setBranch("feature/item");
        source.setPaths(Arrays.asList("src/item"));
        return source;
    }
}
