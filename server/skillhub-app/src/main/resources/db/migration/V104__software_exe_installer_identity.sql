-- Existing EXE revisions have no administrator-confirmed installer identity.
ALTER TABLE software_package_revision ADD COLUMN installer VARCHAR(16);
ALTER TABLE software_package_revision ADD COLUMN product_key VARCHAR(201);
ALTER TABLE software_package_revision ADD CONSTRAINT ck_software_exe_identity CHECK (
    (installer IS NULL AND product_key IS NULL) OR
    (format = 'EXE' AND target_os = 'WINDOWS' AND installer IS NOT NULL AND
        ((installer = 'portable' AND product_key IS NULL) OR
         (installer IN ('inno', 'nsis') AND product_key IS NOT NULL)))
);
