-- 目录显示配置独立于页面；默认仍由随制品分发的permission-catalog决定，数据库只保存企业覆盖。
CREATE TABLE c2k_menu_group_setting (
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    group_key varchar(24) NOT NULL,
    title varchar(40) NOT NULL,
    sort_order integer NOT NULL CHECK (sort_order BETWEEN 0 AND 9999),
    visible boolean NOT NULL,
    revision integer NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, group_key)
);
