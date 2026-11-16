package com.iflytek.skillhub.service;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.software.*;
import com.iflytek.skillhub.storage.software.SoftwareTransferStorage;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Storage cleanup and reservation release commit together; failures retain retriable session state. */
@Service
public class SoftwareUploadReclamationService {
    private final SoftwareUploadSessionService sessions;
    private final SoftwareQuotaService quota;
    private final SoftwareTransferStorage storage;
    public SoftwareUploadReclamationService(SoftwareUploadSessionService sessions, SoftwareQuotaService quota,
            SoftwareTransferStorage storage) { this.sessions = sessions; this.quota = quota; this.storage = storage; }

    @Transactional
    public void rejectCompletion(Long id, Instant now) {
        var session = sessions.lockSession(id);
        if (session.getStatus() == SoftwareUploadSessionStatus.COMPLETING) { session.setCleanupAfter(now); }
    }

    @Transactional
    public void reclaimIdle(Long id, Instant now) {
        var session = sessions.lockSession(id);
        if (!session.isIdleExpired(now)) { return; }
        storage.abortUpload(session.getStorageSessionRef(), session.getObjectKey());
        storage.deleteObject(session.getObjectKey());
        session.markExpired();
        quota.releaseReservation(session.getReservedBytes());
    }

    @Transactional
    public void reclaimCompleting(Long id, Instant now) {
        var session = sessions.lockSession(id);
        if (session.getStatus() != SoftwareUploadSessionStatus.COMPLETING
                || session.getCleanupAfter() == null || now.isBefore(session.getCleanupAfter())) { return; }
        storage.abortUpload(session.getStorageSessionRef(), session.getObjectKey());
        storage.deleteObject(session.getObjectKey());
        session.markCancelledFromCompleting();
        quota.releaseReservation(session.getReservedBytes());
    }
}
