CREATE TABLE environment_access (
    id VARCHAR(36) PRIMARY KEY,
    organization_id VARCHAR(64) NOT NULL REFERENCES organization(id),
    membership_id VARCHAR(64) NOT NULL REFERENCES organization_membership(id),
    user_id VARCHAR(128) NOT NULL REFERENCES user_account(id),
    organization_authority_version BIGINT NOT NULL,
    membership_authority_version BIGINT NOT NULL,
    coordinate VARCHAR(256) NOT NULL,
    operation VARCHAR(32) NOT NULL,
    status VARCHAR(16) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    decided_by VARCHAR(128) REFERENCES user_account(id),
    decided_at TIMESTAMPTZ,
    decision_reason VARCHAR(500),
    revoked_by VARCHAR(128) REFERENCES user_account(id),
    revoked_at TIMESTAMPTZ,
    revocation_reason VARCHAR(500),
    parent_id VARCHAR(36),
    delegated_by VARCHAR(128) REFERENCES user_account(id),
    version BIGINT NOT NULL DEFAULT 0,
    UNIQUE (organization_id, id),
    FOREIGN KEY (organization_id, parent_id) REFERENCES environment_access(organization_id, id),
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED')),
    CHECK (operation = 'install'),
    CHECK (created_at < expires_at),
    CHECK (user_id <> decided_by AND user_id <> delegated_by),
    CHECK ((parent_id IS NULL AND delegated_by IS NULL)
        OR (parent_id IS NOT NULL AND delegated_by IS NOT NULL AND status IN ('APPROVED', 'REVOKED')))
);

CREATE INDEX idx_environment_access_subject
    ON environment_access (organization_id, user_id, coordinate, operation, status, expires_at);
CREATE INDEX idx_environment_access_queue
    ON environment_access (organization_id, created_at DESC, id DESC);
CREATE INDEX idx_environment_access_parent
    ON environment_access (organization_id, parent_id) WHERE parent_id IS NOT NULL;
