package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.domain.software.SoftwareApplicationRepository;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevisionRepository;
import com.iflytek.skillhub.domain.software.SoftwareUploadSessionRepository;
import com.iflytek.skillhub.domain.software.SoftwareUploadSessionStatus;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Retire the application and enqueue all storage cleanup in the same audited transaction. */
@Service
public class SoftwareApplicationDeletionService {
    private final SoftwareApplicationRepository applications;
    private final SoftwareUploadSessionRepository uploads;
    private final SoftwarePackageRevisionRepository packages;
    private final SoftwarePackageDeletionService packageDeletion;
    private final SoftwareUpdateAppService updates;
    private final SoftwareIconService icons;
    private final AuditLogService audit;
    private final RequestIdAccessor requestId;
    private final Clock clock;

    public SoftwareApplicationDeletionService(SoftwareApplicationRepository applications,
            SoftwareUploadSessionRepository uploads, SoftwarePackageRevisionRepository packages,
            SoftwarePackageDeletionService packageDeletion, SoftwareUpdateAppService updates,
            SoftwareIconService icons, AuditLogService audit, RequestIdAccessor requestId, Clock clock) {
        this.applications = applications;
        this.uploads = uploads;
        this.packages = packages;
        this.packageDeletion = packageDeletion;
        this.updates = updates;
        this.icons = icons;
        this.audit = audit;
        this.requestId = requestId;
        this.clock = clock;
    }

    @Transactional
    public void deleteApp(Long id, String confirmSlug, String actor, AuditRequestContext context) {
        var app = applications.findLockedById(id).orElseThrow(() ->
                new DomainNotFoundException("error.software.app.notFound", id));
        if (!app.getSlug().equals(confirmSlug)) {
            throw new DomainBadRequestException("error.software.app.confirmSlug");
        }
        if (uploads.existsByApplicationIdAndStatusIn(id, List.of(
                SoftwareUploadSessionStatus.ACTIVE, SoftwareUploadSessionStatus.COMPLETING))) {
            throw new DomainConflictException("error.software.app.uploadPending");
        }
        updates.deleteApplicationUpdates(id, actor);
        for (var revision : packages.findByApplicationId(id)) {
            packageDeletion.request(revision.getId(), actor, "software.app.delete: " + app.getSlug(), context);
        }
        if (app.getIconVersion() != null) {
            icons.update(id, null, actor, context);
        }
        app.markDeleted(actor, Instant.now(clock));
        applications.save(app);
        audit.record(actor, "software.app.delete", "SOFTWARE_APP", id, requestId.current(),
                context.clientIp(), context.userAgent(), null);
    }
}
