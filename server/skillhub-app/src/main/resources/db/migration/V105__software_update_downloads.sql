-- Historical update reads include probes, metadata and ranges, so cannot be counted reliably.
ALTER TABLE software_application ADD COLUMN update_download_count BIGINT NOT NULL DEFAULT 0;

CREATE TABLE software_update_download (
    fingerprint VARCHAR(64) PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_software_update_download_expiry ON software_update_download (expires_at);
