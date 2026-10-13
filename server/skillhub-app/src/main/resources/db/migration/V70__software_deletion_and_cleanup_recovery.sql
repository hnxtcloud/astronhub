-- Durable tombstones and renewable readers coordinate physical deletion across nodes.
CREATE TABLE software_package_deletion (
    package_revision_id BIGINT PRIMARY KEY REFERENCES software_package_revision(id),
    sha256 VARCHAR(64) NOT NULL,
    byte_size BIGINT NOT NULL,
    requested_by VARCHAR(128) NOT NULL,
    reason VARCHAR(512) NOT NULL,
    requested_at TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    last_error VARCHAR(512),
    entity_version BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX idx_software_deletion_pending ON software_package_deletion(requested_at)
    WHERE completed_at IS NULL;
CREATE TABLE software_package_read_lease (
    id VARCHAR(36) PRIMARY KEY,
    package_revision_id BIGINT NOT NULL REFERENCES software_package_revision(id),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_software_read_lease_package ON software_package_read_lease(package_revision_id, expires_at);

ALTER TABLE software_download_session ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE software_package_revision DROP CONSTRAINT ck_software_package_status;
ALTER TABLE software_package_revision ADD CONSTRAINT ck_software_package_status
    CHECK (status IN ('DRAFT', 'PUBLISHED', 'TAKEN_DOWN', 'DELETING', 'DELETED'));

ALTER TABLE software_upload_session ADD COLUMN cleanup_after TIMESTAMPTZ;
-- Preserve the original seven-day policy for pre-migration incomplete completion attempts.
UPDATE software_upload_session SET cleanup_after = last_activity_at + INTERVAL '7 days' WHERE status = 'COMPLETING';
CREATE INDEX idx_software_upload_cleanup ON software_upload_session(cleanup_after) WHERE status = 'COMPLETING';
