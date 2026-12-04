-- 浏览器按本次配对UUID确认兑换结果，避免同账号不同标签页把其他新设备误报为当前接入成功。
ALTER TABLE c2k_pairing ADD COLUMN device_id varchar(36) REFERENCES c2k_device(id);
