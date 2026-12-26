-- A deleted package is retained as a tombstone for audit and cleanup recovery.
-- It must not reserve the application/content-hash coordinate for a replacement upload.
ALTER TABLE software_package_revision
    DROP CONSTRAINT IF EXISTS uk_software_package_app_sha256;

CREATE UNIQUE INDEX uk_software_package_app_sha256_active
    ON software_package_revision (application_id, sha256)
    WHERE status NOT IN ('DELETING', 'DELETED');
