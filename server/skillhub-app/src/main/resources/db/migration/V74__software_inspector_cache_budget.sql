ALTER TABLE software_inspector_worker ADD COLUMN cache_limit_bytes BIGINT NOT NULL DEFAULT 0;
ALTER TABLE software_inspection_task ADD COLUMN byte_size BIGINT NOT NULL DEFAULT 0;
UPDATE software_inspection_task t SET byte_size = p.byte_size FROM software_package_revision p WHERE p.id = t.package_revision_id;
