CREATE TABLE software_inspector_worker (
    worker_id VARCHAR(200) PRIMARY KEY,
    max_concurrent_inspections INTEGER NOT NULL CHECK (max_concurrent_inspections BETWEEN 1 AND 16),
    memory_limit_bytes BIGINT NOT NULL CHECK (memory_limit_bytes > 0),
    reported_policy_revision BIGINT NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL,
    tool_manifest VARCHAR(16000) NOT NULL
);
