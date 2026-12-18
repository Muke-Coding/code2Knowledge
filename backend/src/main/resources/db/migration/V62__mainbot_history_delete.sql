-- 仅移除个人会话入口，保留历史消息、确认回执和业务审计。
ALTER TABLE c2k_mainbot_session ADD COLUMN deleted_at timestamptz;
