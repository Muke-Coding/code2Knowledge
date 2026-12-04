package com.code2knowledge.directory.domain.dto;

import lombok.Data;

/** 设备完成目录选择的无路径结果；本机绝对路径只保留在运行时。 */
@Data
public class CompleteDirectorySelectionDTO {
    /** COMPLETED、CANCELLED或FAILED。 */
    private String result;

    /** 已登记文件数；完成时为1至128，其他结果固定0。 */
    private Integer fileCount;
}
