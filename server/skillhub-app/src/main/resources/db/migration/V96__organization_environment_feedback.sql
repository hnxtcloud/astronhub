-- Receipts are scoped by the *current membership* obtained from the principal.
-- Changing the membership cannot replace another member's last verified snapshot.
CREATE TABLE organization_deployment_report (
    id BIGSERIAL PRIMARY KEY,
    organization_id VARCHAR(64) NOT NULL REFERENCES organization(id),
    membership_id VARCHAR(64) NOT NULL REFERENCES organization_membership(id),
    report_id VARCHAR(36) NOT NULL,
    deployment_id VARCHAR(36) NOT NULL,
    action VARCHAR(16) NOT NULL CHECK (action IN ('setup', 'sync', 'repair', 'use')),
    entries JSONB NOT NULL CHECK (jsonb_typeof(entries) = 'array' AND jsonb_array_length(entries) <= 200),
    recorded_at TIMESTAMPTZ NOT NULL,
    UNIQUE (organization_id, membership_id, report_id)
);

CREATE INDEX idx_org_deployment_report_time
    ON organization_deployment_report (organization_id, recorded_at DESC, id DESC);

CREATE TABLE organization_resource_budget (
    id BIGSERIAL PRIMARY KEY,
    organization_id VARCHAR(64) NOT NULL REFERENCES organization(id),
    coordinate VARCHAR(256) NOT NULL,
    license VARCHAR(80) NOT NULL,
    seats INTEGER NOT NULL CHECK (seats >= 0),
    cost_center VARCHAR(64) NOT NULL,
    currency VARCHAR(3) NOT NULL,
    unit_cost_minor BIGINT NOT NULL CHECK (unit_cost_minor >= 0),
    revision BIGINT NOT NULL,
    UNIQUE (organization_id, coordinate)
);
