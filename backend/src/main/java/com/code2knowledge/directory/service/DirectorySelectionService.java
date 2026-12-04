package com.code2knowledge.directory.service;

import com.code2knowledge.authorization.constant.PermissionCodes;
import com.code2knowledge.common.exception.ApiException;
import com.code2knowledge.directory.domain.dto.CompleteDirectorySelectionDTO;
import com.code2knowledge.directory.domain.dto.CreateDirectorySelectionDTO;
import com.code2knowledge.directory.domain.entity.DirectorySelectionDO;
import com.code2knowledge.directory.domain.vo.DirectorySelectionLeaseVO;
import com.code2knowledge.directory.domain.vo.DirectorySelectionVO;
import com.code2knowledge.directory.mapper.DirectorySelectionMapper;
import com.code2knowledge.identity.domain.entity.AccountDO;
import com.code2knowledge.identity.service.IdentityService;
import com.code2knowledge.runtime.domain.entity.DeviceDO;
import com.code2knowledge.runtime.mapper.RuntimeMapper;
import com.code2knowledge.runtime.service.RuntimeService;
import com.code2knowledge.source.domain.vo.SourceVO;
import com.code2knowledge.source.mapper.SourceMapper;
import java.time.Instant;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 设备资料目录选择编排；浏览器只创建/读取状态，设备Bearer领取并完成，绝对路径不进入平台。 */
@Service
@Profile("platform")
@RequiredArgsConstructor
public class DirectorySelectionService {
    /** 目录选择持久化入口。 */
    private final DirectorySelectionMapper mapper;

    /** 设备身份与所有者隔离。 */
    private final RuntimeService runtime;

    /** 设备行锁，保证请求只面向本人有效设备。 */
    private final RuntimeMapper devices;

    /** 当前资料授权与配置版本。 */
    private final SourceMapper sources;

    /** 浏览器身份与动作权限。 */
    private final IdentityService identity;

    /**
     * 为本人设备和已授权资料创建5分钟目录选择请求；同设备同资料旧待领取请求取消。
     *
     * @param input 设备、资料来源及版本
     * @return 新请求状态
     * @throws ApiException 参数400、身份401、动作403、设备或资料404、版本409
     */
    @Transactional
    public DirectorySelectionVO create(CreateDirectorySelectionDTO input) {
        AccountDO actor = identity.require(PermissionCodes.ANALYSIS_CREATE);
        identity.require(PermissionCodes.SOURCE_ANALYZE);
        if (input == null
                || input.getDeviceId() == null
                || input.getSourceId() == null
                || input.getRevision() == null
                || input.getRevision() < 0) invalid();
        DeviceDO device =
                devices.lockOwned(actor.getTenantId(), actor.getId(), input.getDeviceId());
        if (device == null || device.isRevoked())
            throw new ApiException(404, "NOT_FOUND", "设备不存在或无访问权限");
        SourceVO source =
                sources.visible(
                        actor.getTenantId(), input.getSourceId(), actor.getId(), false, true);
        if (source == null || !"DOCUMENT".equals(source.getKind()))
            throw new ApiException(404, "NOT_FOUND", "资料来源不存在或无分析授权");
        if (source.getRevision() != input.getRevision())
            throw new ApiException(409, "SOURCE_CHANGED", "来源已变化，请重新选择");
        mapper.cancelPending(actor.getTenantId(), actor.getId(), device.getId(), source.getId());
        DirectorySelectionDO selection = new DirectorySelectionDO();
        selection.setId(UUID.randomUUID().toString());
        selection.setTenantId(actor.getTenantId());
        selection.setOwnerId(actor.getId());
        selection.setDeviceId(device.getId());
        selection.setSourceId(source.getId());
        selection.setSourceRevision(source.getRevision());
        mapper.insert(selection, Instant.now().plusSeconds(300).toString());
        return get(selection.getId());
    }

    /**
     * @param id 本人目录选择UUID
     * @return 当前状态；不返回绝对路径
     * @throws ApiException 身份401、动作403、非本人404
     */
    @Transactional(readOnly = true)
    public DirectorySelectionVO get(String id) {
        AccountDO actor = identity.require(PermissionCodes.ANALYSIS_CREATE);
        DirectorySelectionVO result = mapper.owned(actor.getTenantId(), actor.getId(), id);
        if (result == null) throw new ApiException(404, "NOT_FOUND", "目录选择请求不存在");
        return result;
    }

    /**
     * 设备领取最早待选择请求；只使用专用Bearer，不接受浏览器会话。
     *
     * @param authorization 设备Bearer
     * @return 请求元数据或空租约
     * @throws ApiException 设备401
     */
    @Transactional
    public DirectorySelectionLeaseVO claim(String authorization) {
        DeviceDO device = runtime.taskDevice(authorization);
        mapper.expire(device.getId());
        DirectorySelectionLeaseVO candidate = mapper.candidate(device.getId());
        if (candidate == null) return new DirectorySelectionLeaseVO(false, "", "", 0, "", "");
        if (mapper.claim(candidate.getId()) != 1)
            return new DirectorySelectionLeaseVO(false, "", "", 0, "", "");
        return candidate;
    }

    /**
     * 设备提交目录选择结果；完成前已由运行时自动保存资料根和文件身份。
     *
     * @param authorization 设备Bearer
     * @param id 已领取请求UUID
     * @param input 固定结果和文件数，不含路径
     * @return 完成后的状态
     * @throws ApiException 参数400、设备401、请求过期或非本设备409
     */
    @Transactional
    public DirectorySelectionVO complete(
            String authorization, String id, CompleteDirectorySelectionDTO input) {
        DeviceDO device = runtime.taskDevice(authorization);
        if (input == null
                || !java.util.Arrays.asList("COMPLETED", "CANCELLED", "FAILED")
                        .contains(input.getResult())
                || input.getFileCount() == null) invalid();
        int count = input.getFileCount();
        if (("COMPLETED".equals(input.getResult()) && (count < 1 || count > 128))
                || (!"COMPLETED".equals(input.getResult()) && count != 0)) invalid();
        DirectorySelectionDO locked = mapper.lockClaimed(id, device.getId());
        if (locked == null)
            throw new ApiException(409, "DIRECTORY_SELECTION_EXPIRED", "目录选择已过期或不属于当前设备");
        String message =
                "COMPLETED".equals(input.getResult())
                        ? "已选择设备资料目录"
                        : "CANCELLED".equals(input.getResult()) ? "已取消设备目录选择" : "无法读取设备目录";
        if (mapper.finish(id, input.getResult(), count, message) != 1)
            throw new ApiException(409, "DIRECTORY_SELECTION_EXPIRED", "目录选择已结束");
        DirectorySelectionVO result = mapper.deviceView(id, device.getId());
        if (result == null) throw new ApiException(404, "NOT_FOUND", "目录选择请求不存在");
        return result;
    }

    /**
     * @throws ApiException 固定400，不回显设备路径或原始输入
     */
    private static void invalid() {
        throw new ApiException(400, "INVALID_DIRECTORY_SELECTION", "请选择本人设备、已授权资料和当前版本");
    }
}
