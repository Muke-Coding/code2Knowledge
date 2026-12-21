-- 附件与用户消息同事务绑定；元数据查询不读取原文，删除会话后沿用会话墓碑鉴权。
CREATE TABLE c2k_mainbot_attachment (
 seq bigserial UNIQUE,
 id varchar(36) PRIMARY KEY,
 session_id varchar(36) NOT NULL REFERENCES c2k_mainbot_session(id),
 message_id varchar(36) NOT NULL REFERENCES c2k_mainbot_message(id),
 name varchar(240) NOT NULL,
 mime_type varchar(120) NOT NULL,
 size bigint NOT NULL CHECK(size > 0),
 content bytea NOT NULL
);
CREATE INDEX c2k_mainbot_attachment_message ON c2k_mainbot_attachment(session_id,message_id);
