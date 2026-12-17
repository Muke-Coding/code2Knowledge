-- 普通助手对话不绑定业务系统；保留非空系统的复合外键及逐工具资源授权。
ALTER TABLE c2k_mainbot_session ALTER COLUMN system_id DROP NOT NULL;
