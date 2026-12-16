-- Keep the FK for live uploads. Cleanup tasks may outlive a deleted draft and
-- must retain their object keys and quota until storage confirms deletion.
ALTER TABLE software_asset_upload ALTER COLUMN release_id DROP NOT NULL;
ALTER TABLE software_asset_upload ADD CONSTRAINT ck_software_asset_upload_owner
    CHECK (release_id IS NOT NULL OR state IN ('CLEANUP', 'DELETE_USED', 'CLEANED'));
CREATE INDEX idx_software_asset_upload_release ON software_asset_upload(release_id, id);
