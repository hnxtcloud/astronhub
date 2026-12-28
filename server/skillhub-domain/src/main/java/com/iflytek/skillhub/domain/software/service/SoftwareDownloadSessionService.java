package com.iflytek.skillhub.domain.software.service;

import com.iflytek.skillhub.domain.software.*;

import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Creates and revalidates logical download sessions. Publication and
 * permission checks run again on every range request; the session only avoids
 * double-counting resumed transfers of the same logical download.
 */
@Service
public class SoftwareDownloadSessionService {

    private final SoftwareDownloadSessionRepository sessionRepository;
    private final SoftwarePackageRevisionRepository packageRepository;
    private final SoftwareApplicationRepository applicationRepository;
    private final SoftwarePolicyService policyService;

    public SoftwareDownloadSessionService(SoftwareDownloadSessionRepository sessionRepository,
                                          SoftwarePackageRevisionRepository packageRepository,
                                          SoftwareApplicationRepository applicationRepository,
                                          SoftwarePolicyService policyService) {
        this.sessionRepository = sessionRepository;
        this.packageRepository = packageRepository;
        this.applicationRepository = applicationRepository;
        this.policyService = policyService;
    }

    public record IssuedDownloadSession(SoftwareDownloadSession session, SoftwarePackageRevision revision) {
    }

    /** Issues a session for a downloadable (published app + published package) revision. */
    @Transactional
    public IssuedDownloadSession createSession(Long packageRevisionId, String userId, Instant now) {
        SoftwarePackageRevision revision = requireDownloadable(packageRevisionId, true);
        int idleMinutes = (int) policyService.requireActive()
                .config().downloadSessionIdleTimeoutMinutes();
        SoftwareDownloadSession session = new SoftwareDownloadSession(
                UUID.randomUUID().toString(), userId, packageRevisionId, true, idleMinutes, now);
        SoftwareDownloadSession saved = sessionRepository.save(session);
        applicationRepository.incrementDownloadCount(revision.getApplicationId());
        return new IssuedDownloadSession(saved, revision);
    }

    /**
     * Loads a live session for streaming. Ownership, expiry and — via the
     * returned revision — the current governance state are all rechecked here;
     * the caller still streams through the storage layer.
     */
    @Transactional
    public ActiveDownload openForDownload(String sessionId, String userId, Instant now) {
        SoftwareDownloadSession session = sessionRepository.findById(sessionId)
                .orElseThrow(() -> new DomainNotFoundException(
                        "error.software.download.sessionNotFound", sessionId));
        session.requireOwner(userId);
        if (session.isExpired(now)) {
            throw new DomainNotFoundException("error.software.download.sessionExpired", sessionId);
        }
        SoftwarePackageRevision revision = requireDownloadable(session.getPackageRevisionId(), true);
        session.touch(now);
        sessionRepository.save(session);
        return new ActiveDownload(session, revision);
    }

    @Transactional
    public SoftwarePackageRevision requireGuestDownloadable(Long packageId) {
        return requireDownloadable(packageId, false);
    }

    private SoftwarePackageRevision requireDownloadable(Long packageId, boolean authenticated) {
        Long applicationId = packageRepository.findApplicationIdById(packageId)
                .orElseThrow(() -> new DomainNotFoundException("error.software.package.notFound", packageId));
        SoftwareApplication application = applicationRepository.findLockedById(applicationId)
                .orElseThrow(() -> new DomainNotFoundException("error.software.app.notFound", applicationId));
        if (!application.isVisibleInCatalog(authenticated)) {
            if (authenticated) {
                throw new DomainNotFoundException("error.software.app.notFound", applicationId);
            }
            throw new DomainNotFoundException("error.software.package.notFound", packageId);
        }
        SoftwarePackageRevision revision = packageRepository.findLockedById(packageId)
                .orElseThrow(() -> new DomainNotFoundException("error.software.package.notFound", packageId));
        if (revision.getStatus() != SoftwarePackageStatus.PUBLISHED) {
            throw new DomainNotFoundException("error.software.package.notFound", packageId);
        }
        return revision;
    }

    public record ActiveDownload(SoftwareDownloadSession session, SoftwarePackageRevision revision) {
    }
}
