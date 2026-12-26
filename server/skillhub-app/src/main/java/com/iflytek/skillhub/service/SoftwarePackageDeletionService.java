package com.iflytek.skillhub.service;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.software.*;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.storage.software.SoftwareTransferStorage;
import java.time.Clock;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionTemplate;

/** Durable storage deletion with reader exclusion and exactly-once quota release. */
@Service
public class SoftwarePackageDeletionService {
    private final SoftwarePackageRevisionRepository packages;
    private final SoftwarePackageDeletionRepository jobs;
    private final SoftwarePackageReadLeaseRepository readers;
    private final SoftwareRecommendationRepository recommendations;
    private final SoftwareQuotaService quota;
    private final SoftwareTransferStorage storage;
    private final AuditLogService audit;
    private final TransactionTemplate transactions;
    private final Clock clock;

    public SoftwarePackageDeletionService(SoftwarePackageRevisionRepository packages,
            SoftwarePackageDeletionRepository jobs, SoftwarePackageReadLeaseRepository readers,
            SoftwareRecommendationRepository recommendations, SoftwareQuotaService quota,
            SoftwareTransferStorage storage, AuditLogService audit, TransactionTemplate transactions, Clock clock) {
        this.packages = packages; this.jobs = jobs; this.readers = readers;
        this.recommendations = recommendations; this.quota = quota; this.storage = storage;
        this.audit = audit; this.transactions = transactions; this.clock = clock;
    }

    public record DeletionStatus(Long packageRevisionId, String status, String requestedBy,
            Instant requestedAt, String reason, Instant completedAt, String lastError) { }

    public DeletionStatus request(Long id, String actor, String reason, AuditRequestContext context) {
        if (reason == null || reason.isBlank() || reason.length() > 512) {
            throw new DomainBadRequestException("error.software.deletion.reasonRequired");
        }
        return transactions.execute(tx -> {
            var revision = packages.findLockedById(id).orElseThrow(() ->
                    new DomainNotFoundException("error.software.package.notFound", id));
            var existing = jobs.findById(id);
            if (existing.isPresent()) { return response(existing.get()); }
            if (revision.getStatus() != SoftwarePackageStatus.DRAFT
                    && revision.getStatus() != SoftwarePackageStatus.PUBLISHED
                    && revision.getStatus() != SoftwarePackageStatus.TAKEN_DOWN) {
                throw new DomainBadRequestException("error.software.deletion.takeDownFirst");
            }
            if (revision.getStatus() == SoftwarePackageStatus.PUBLISHED) {
                revision.takeDown();
                recommendations.deleteByPackageRevisionId(id);
            }
            revision.markDeleting();
            packages.save(revision);
            var job = jobs.save(new SoftwarePackageDeletion(revision, actor, reason.trim(), Instant.now(clock)));
            audit.record(actor, "software.package.delete.requested", "SOFTWARE_PACKAGE", id, null,
                    context == null ? null : context.clientIp(), context == null ? null : context.userAgent(),
                    "{\"sha256\":\"" + revision.getSha256() + "\"}");
            return response(job);
        });
    }

    public DeletionStatus status(Long id) {
        return response(jobs.findById(id).orElseThrow(() ->
                new DomainNotFoundException("error.software.deletion.notFound", id)));
    }

    public void process(Long id) {
        transactions.executeWithoutResult(tx -> {
            var revision = packages.findLockedById(id).orElseThrow();
            var job = jobs.findById(id).orElseThrow();
            if (job.getCompletedAt() != null
                    || readers.countByPackageRevisionIdAndExpiresAtAfter(id, Instant.now(clock)) > 0) { return; }
            try {
                storage.deleteObject(revision.getObjectKey());
            } catch (RuntimeException failure) {
                job.failed(); jobs.save(job);
                org.slf4j.LoggerFactory.getLogger(getClass()).warn("Software package deletion pending for {}", id, failure);
                return;
            }
            quota.releaseUsed(job.getByteSize());
            revision.markDeleted(); packages.save(revision);
            job.complete(Instant.now(clock)); jobs.save(job);
            audit.record(job.getRequestedBy(), "software.package.delete.completed", "SOFTWARE_PACKAGE", id,
                    null, null, null, null);
        });
    }

    @Scheduled(fixedDelay = 30000, initialDelay = 30000)
    public void retryPending() {
        for (var job : jobs.findTop20ByCompletedAtIsNullOrderByRequestedAtAsc()) {
            try { process(job.getPackageRevisionId()); }
            catch (RuntimeException failure) {
                org.slf4j.LoggerFactory.getLogger(getClass()).warn("Software deletion retry failed for {}",
                        job.getPackageRevisionId(), failure);
            }
        }
    }

    private DeletionStatus response(SoftwarePackageDeletion job) {
        return new DeletionStatus(job.getPackageRevisionId(), job.getCompletedAt() == null ? "PENDING" : "COMPLETED",
                job.getRequestedBy(), job.getRequestedAt(), job.getReason(), job.getCompletedAt(), job.getLastError());
    }
}
