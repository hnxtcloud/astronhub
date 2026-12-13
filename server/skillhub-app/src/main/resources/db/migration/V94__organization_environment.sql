CREATE TABLE organization_environment (
    id BIGSERIAL PRIMARY KEY,
    organization_id VARCHAR(64) NOT NULL REFERENCES organization(id),
    layer VARCHAR(32) NOT NULL CHECK (layer IN ('ENTERPRISE','DEPARTMENT','POSITION','PROJECT','PERSONAL','ASSIGNMENT')),
    scope_key VARCHAR(256) NOT NULL,
    resources JSONB NOT NULL,
    position_key VARCHAR(64),
    membership_revision BIGINT,
    projects JSONB NOT NULL,
    version BIGINT NOT NULL,
    UNIQUE (organization_id, layer, scope_key)
);
