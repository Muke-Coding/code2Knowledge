-- 只保存固定CLI探测事实；无可执行路径、账号、模型端点或密钥。旧设备空清单表示尚未扫描。
ALTER TABLE c2k_device ADD COLUMN agent_inventory text NOT NULL DEFAULT '[]';
ALTER TABLE c2k_device ADD COLUMN agent_scanned_at timestamptz;
