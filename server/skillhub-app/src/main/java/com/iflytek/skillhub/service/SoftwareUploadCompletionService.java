package com.iflytek.skillhub.service;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.software.service.SoftwareInspectionTaskService;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.domain.software.service.SoftwarePackageService;
import com.iflytek.skillhub.domain.software.service.SoftwareQuotaService;
import com.iflytek.skillhub.domain.software.SoftwareUploadSession;
import com.iflytek.skillhub.domain.software.service.SoftwareUploadSessionService;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Commits an upload completion atomically: package revision, quota
 * confirmation and session completion either all land or none do. Idempotent:
 * a retry after a crash finds the revision created by the previous attempt
 * (same object key) and finishes the remaining steps without double-charging
 * the quota. Auto-inspected formats additionally get a persistent
 * static-inspection task in the same transaction.
 */
@Service
public class SoftwareUploadCompletionService {

    private final SoftwarePackageService packageService;
    private final SoftwareQuotaService quotaService;
    private final SoftwareUploadSessionService sessionService;
    private final SoftwareInspectionTaskService inspectionTaskService;
    private final SoftwareTransferAuditService audit;
    private final com.iflytek.skillhub.domain.software.SoftwareUploadChunkRepository chunks;
    private final com.iflytek.skillhub.storage.software.SoftwareTransferStorage storage;

    public SoftwareUploadCompletionService(SoftwarePackageService packageService,
                                           SoftwareQuotaService quotaService,
                                           SoftwareUploadSessionService sessionService,
                                           SoftwareInspectionTaskService inspectionTaskService,
                                           SoftwareTransferAuditService audit,
                                           com.iflytek.skillhub.storage.software.SoftwareTransferStorage storage,
                                           com.iflytek.skillhub.domain.software.SoftwareUploadChunkRepository chunks) {
        this.packageService = packageService;
        this.quotaService = quotaService;
        this.sessionService = sessionService;
        this.inspectionTaskService = inspectionTaskService;
        this.audit = audit;
        this.storage = storage;
        this.chunks = chunks;
    }

    /** The session row excludes concurrent completion and cleanup while provider bytes are verified. */
    @Transactional
    public Long completeStored(Long sessionId, java.util.List<Integer> orderedChunks) {
        SoftwareUploadSession session = sessionService.lockSession(sessionId);
        if (session.getCompletedRevisionId() != null) { return session.getCompletedRevisionId(); }
        if (session.getStatus() != com.iflytek.skillhub.domain.software.SoftwareUploadSessionStatus.COMPLETING) {
            throw new com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException(
                    "error.software.upload.sessionNotActive", session.getStatus());
        }
        var result = storage.completeUpload(session.getStorageSessionRef(), session.getObjectKey(), orderedChunks);
        if (result.byteSize() != session.getExpectedByteSize()) {
            throw new com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException(
                    "error.software.upload.completedLengthMismatch", result.byteSize(), session.getExpectedByteSize());
        }
        verifyManifest(session);
        return finalizeCompletion(sessionId, result.sha256Hex(), result.byteSize());
    }

    /** Recovery trusts the acknowledged manifest, never just an existing object's length or new digest. */
    private void verifyManifest(SoftwareUploadSession session) {
        var manifest = chunks.findBySessionId(session.getId()).stream()
                .sorted(java.util.Comparator.comparingInt(com.iflytek.skillhub.domain.software.SoftwareUploadChunk::getChunkNo)).toList();
        try (var stream = storage.readRange(session.getObjectKey(), 0, session.getExpectedByteSize())) {
            byte[] buffer = new byte[65536];
            for (var chunk : manifest) {
                var digest = java.security.MessageDigest.getInstance("SHA-256");
                long remaining = chunk.getByteSize();
                while (remaining > 0) {
                    int n = stream.read(buffer, 0, (int) Math.min(buffer.length, remaining));
                    if (n < 0) throw new java.io.IOException("Truncated completed upload");
                    digest.update(buffer, 0, n); remaining -= n;
                }
                if (!java.util.HexFormat.of().formatHex(digest.digest()).equalsIgnoreCase(chunk.getSha256())) {
                    throw new DomainConflictException("error.software.upload.chunkConflict", chunk.getChunkNo());
                }
            }
            if (manifest.size() != session.totalChunks() || stream.read() != -1) {
                throw new DomainConflictException("error.software.upload.chunkConflict", 0);
            }
        } catch (java.io.IOException | java.security.NoSuchAlgorithmException failure) {
            throw new com.iflytek.skillhub.storage.StorageAccessException("verifyManifest", session.getObjectKey(), failure);
        }
    }

    /**
     * Runs inside one transaction. A conflicting SHA-256 belonging to a
     * different object key is a genuine duplicate and aborts the whole
     * completion; the caller then cleans up the merged bytes.
     */
    @Transactional
    public Long finalizeCompletion(Long sessionId, String sha256Hex, long actualByteSize) {
        SoftwareUploadSession session = sessionService.lockSession(sessionId);
        if (session.getCompletedRevisionId() != null) { return session.getCompletedRevisionId(); }
        if (session.getStatus() != com.iflytek.skillhub.domain.software.SoftwareUploadSessionStatus.COMPLETING) {
            throw new com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException(
                    "error.software.upload.sessionNotActive", session.getStatus());
        }
        var existing = packageService.findByApplicationIdAndSha256(
                session.getApplicationId(), sha256Hex);
        SoftwarePackageRevision revision;
        if (existing.isPresent()) {
            SoftwarePackageRevision found = existing.get();
            if (!found.getObjectKey().equals(session.getObjectKey())) {
                throw new DomainConflictException("error.software.package.duplicateSha256", sha256Hex);
            }
            // Crash recovery: the previous attempt created the revision but
            // never committed the quota move or the session state.
            revision = found;
        } else {
            revision = packageService.register(session.getReleaseId(), session.getApplicationId(),
                    session.getTargetOs(), session.getTargetArch(), session.getTargetDistro(),
                    session.getApplicabilityNote(), session.getFormat(),
                    session.getOriginalFullVersion(), null, session.getFileName(), sha256Hex,
                    actualByteSize, session.getObjectKey(), session.getOwnerUserId());
        }
        quotaService.confirmReservation(session.getReservedBytes(), actualByteSize);
        sessionService.markCompleted(session.getId(), revision.getId());
        inspectionTaskService.createForRevision(revision);
        audit.record(session.getOwnerUserId(), "software.upload.complete", "SOFTWARE_UPLOAD", session.getId(),
                java.util.Map.of("packageRevisionId", revision.getId(), "sha256", sha256Hex,
                        "byteSize", actualByteSize));
        return revision.getId();
    }
}
