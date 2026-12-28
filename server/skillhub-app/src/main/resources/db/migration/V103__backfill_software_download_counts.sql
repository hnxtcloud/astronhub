-- Old releases marked issued sessions as counted, but never incremented the application.
-- The matching software.download.start audit rows describe the same sessions.
-- Guest GETs have no session or historical range metadata, only one audit row per request.
UPDATE software_application AS app
SET download_count = totals.starts
FROM (
    SELECT p.application_id, COUNT(*) AS starts
    FROM software_package_revision p
    JOIN (
        SELECT package_revision_id
        FROM software_download_session
        WHERE counted
        UNION ALL
        SELECT target_id
        FROM audit_log
        WHERE action = 'software.download.guest'
          AND target_type = 'SOFTWARE_PACKAGE'
          AND (result IS NULL OR result = 'SUCCESS')
    ) AS downloads ON downloads.package_revision_id = p.id
    GROUP BY p.application_id
) AS totals
WHERE app.id = totals.application_id AND app.download_count = 0;
