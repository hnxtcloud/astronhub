CREATE TABLE software_service_node (
    node_id VARCHAR(200) PRIMARY KEY,
    request_body_limit_bytes BIGINT NOT NULL CHECK (request_body_limit_bytes >= 0),
    reported_policy_revision BIGINT NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL
);
