-- One provider object identity belongs to one durable upload intent, including failed initiation.
CREATE UNIQUE INDEX uk_software_upload_object_key ON software_upload_session (object_key);
