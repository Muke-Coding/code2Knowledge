CREATE TABLE c2k_directory_selection (
    id varchar(36) PRIMARY KEY,
    tenant_id varchar(36) NOT NULL REFERENCES c2k_tenant(id),
    owner_id varchar(36) NOT NULL REFERENCES c2k_account(id),
    device_id varchar(36) NOT NULL REFERENCES c2k_device(id),
    source_id varchar(36) NOT NULL REFERENCES c2k_source(id),
    source_revision integer NOT NULL CHECK (source_revision >= 0),
    state varchar(20) NOT NULL CHECK (state IN ('PENDING', 'CLAIMED', 'COMPLETED', 'CANCELLED', 'FAILED', 'EXPIRED')),
    file_count integer NOT NULL DEFAULT 0 CHECK (file_count BETWEEN 0 AND 128),
    message varchar(500) NOT NULL DEFAULT '',
    expires_at timestamptz NOT NULL,
    claimed_at timestamptz,
    completed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX c2k_directory_selection_pending
    ON c2k_directory_selection (device_id, created_at)
    WHERE state = 'PENDING';

CREATE INDEX c2k_directory_selection_owner
    ON c2k_directory_selection (tenant_id, owner_id, created_at DESC);
