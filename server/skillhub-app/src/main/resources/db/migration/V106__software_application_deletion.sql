-- Keep application IDs for package deletion, audit and transfer history.
ALTER TABLE software_application ADD COLUMN deleted_at TIMESTAMPTZ;
ALTER TABLE software_application DROP CONSTRAINT uk_software_application_slug;
CREATE UNIQUE INDEX uk_software_application_slug ON software_application (slug) WHERE deleted_at IS NULL;
