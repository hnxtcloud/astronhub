ALTER TABLE software_application
    ADD COLUMN guest_access_enabled BOOLEAN NOT NULL DEFAULT FALSE;
