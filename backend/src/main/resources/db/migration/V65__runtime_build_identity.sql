-- 构建身份与协议版本分离；历史设备保持未知，下一次新版心跳补齐。
ALTER TABLE c2k_device ADD COLUMN build_id varchar(64) NOT NULL DEFAULT '';
ALTER TABLE c2k_device ADD COLUMN build_at varchar(15) NOT NULL DEFAULT '';
