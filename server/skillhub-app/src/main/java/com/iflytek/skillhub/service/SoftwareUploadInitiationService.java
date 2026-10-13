package com.iflytek.skillhub.service;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.software.SoftwareUploadSession;
import com.iflytek.skillhub.domain.software.service.SoftwareUploadSessionService;
import com.iflytek.skillhub.storage.software.SoftwareTransferStorage;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Initializes a durably admitted intent; rollback retains its object identity and quota for reclamation. */
@Service
public class SoftwareUploadInitiationService {
    private final SoftwareUploadSessionService sessions;
    private final SoftwareTransferStorage storage;
    private final SoftwareTransferAuditService audit;
    public SoftwareUploadInitiationService(SoftwareUploadSessionService sessions,
            SoftwareTransferStorage storage, SoftwareTransferAuditService audit) {
        this.sessions = sessions; this.storage = storage; this.audit = audit;
    }
    @Transactional
    public SoftwareUploadSession initialize(Long id, String owner) {
        var session = sessions.lockSession(id);
        session.requireOwner(owner);
        session.requireActive();
        if (session.getStorageSessionRef() == null) {
            session.assignStorageSessionRef(storage.initiateUpload(session.getObjectKey()));
        }
        audit.record(owner, "software.upload.create", "SOFTWARE_UPLOAD", id,
                java.util.Map.of("applicationId", session.getApplicationId(), "releaseId", session.getReleaseId(),
                        "byteSize", session.getExpectedByteSize(), "format", session.getFormat().name(),
                        "policyRevision", session.getPolicyRevision()));
        return session;
    }
}
