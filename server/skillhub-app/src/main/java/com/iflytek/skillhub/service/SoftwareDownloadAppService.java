package com.iflytek.skillhub.service;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.software.SoftwareDownloadSession;
import com.iflytek.skillhub.domain.software.service.SoftwareDownloadSessionService;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.dto.software.SoftwareDownloadSessionResponse;
import com.iflytek.skillhub.storage.software.SoftwareTransferStorage;
import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Issues logical download sessions and exposes storage-backed reads for the
 * streaming endpoint. Publication and permission re-checks live in the domain
 * service; this class only wires storage access and response metadata.
 */
@Service
public class SoftwareDownloadAppService {

    private final SoftwareDownloadSessionService sessionService;
    private final SoftwareTransferStorage transferStorage;
    private final Clock clock;
    private final SoftwarePackageReadLeaseService readLeases;
    private final SoftwareTransferAuditService audit;

    public SoftwareDownloadAppService(SoftwareDownloadSessionService sessionService,
                                      SoftwareTransferStorage transferStorage,
                                      Clock clock, SoftwarePackageReadLeaseService readLeases,
                                      SoftwareTransferAuditService audit) {
        this.sessionService = sessionService;
        this.transferStorage = transferStorage;
        this.clock = clock;
        this.readLeases = readLeases;
        this.audit = audit;
    }

    @Transactional
    public SoftwareDownloadSessionResponse createSession(Long packageRevisionId, String userId) {
        SoftwareDownloadSessionService.IssuedDownloadSession issued =
                sessionService.createSession(packageRevisionId, userId, Instant.now(clock));
        SoftwareDownloadSession session = issued.session();
        audit.record(userId, "software.download.start", "SOFTWARE_PACKAGE", packageRevisionId,
                Map.of("downloadSessionId", session.getId(), "byteSize", issued.revision().getByteSize(),
                        "sha256", issued.revision().getSha256()));
        return new SoftwareDownloadSessionResponse(session.getId(),
                "/api/v1/software/downloads/" + session.getId(), session.getExpiresAt());
    }

    /**
     * Revalidates the session and governance state, then resolves the object
     * size so the controller can negotiate Range/206/416 without loading bytes.
     */
    public DownloadTarget open(String sessionId, String userId) {
        SoftwareDownloadSessionService.ActiveDownload active =
                sessionService.openForDownload(sessionId, userId, Instant.now(clock));
        SoftwarePackageRevision revision = active.revision();
        long size = transferStorage.objectSize(revision.getObjectKey());
        return new DownloadTarget(revision, size, false);
    }

    @Transactional
    public DownloadTarget openGuestDownload(Long packageId, String actorId, boolean headOnly) {
        SoftwarePackageRevision revision = sessionService.requireGuestDownloadable(packageId);
        long size = transferStorage.objectSize(revision.getObjectKey());
        if (!headOnly) {
            audit.record(actorId, "software.download.guest", "SOFTWARE_PACKAGE", packageId,
                    Map.of("byteSize", size, "sha256", revision.getSha256()));
        }
        return new DownloadTarget(revision, size, true);
    }

    /** Bounded read of {@code length} bytes at {@code offset}; caller closes the stream. */
    public java.io.InputStream openRange(DownloadTarget target, long offset, long length) {
        if (target.guest()) {
            return readLeases.openForGuestDownload(target.revision().getId(), offset, length);
        }
        return readLeases.open(target.revision().getId(), offset, length, false);
    }

    public record DownloadTarget(SoftwarePackageRevision revision, long byteSize, boolean guest) {
    }
}
