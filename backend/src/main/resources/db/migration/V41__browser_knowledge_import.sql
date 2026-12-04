-- 浏览器导入由当前成员负责，不虚构设备关联；既有设备外键与历史执行引用保留。
ALTER TABLE c2k_candidate ALTER COLUMN device_id DROP NOT NULL;
