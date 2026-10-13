package com.iflytek.skillhub.task;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.software.service.SoftwarePolicyService;
import com.iflytek.skillhub.domain.software.service.SoftwareUploadSessionService;
import com.iflytek.skillhub.service.SoftwareUploadReclamationService;
import java.time.Clock;
import java.time.Instant;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Dynamic cadence only affects scanning; each session owns its immutable cleanup deadline. */
@Component
public class SoftwareUploadCleanupTask {
    private final SoftwareUploadSessionService sessions;
    private final SoftwarePolicyService policies;
    private final SoftwareUploadReclamationService reclamation;
    private final Clock clock;
    private Instant lastScan;
    public SoftwareUploadCleanupTask(SoftwareUploadSessionService sessions, SoftwarePolicyService policies,
            SoftwareUploadReclamationService reclamation, Clock clock) {
        this.sessions = sessions; this.policies = policies; this.reclamation = reclamation; this.clock = clock;
    }
    @Scheduled(fixedDelay = 1000, initialDelay = 1000)
    public synchronized void reclaimExpiredSessions() {
        var policy = policies.findActive();
        if (policy == null) { return; }
        Instant now = Instant.now(clock);
        if (lastScan != null && now.isBefore(lastScan.plusSeconds(policy.config().cleanupScanIntervalMinutes() * 60))) { return; }
        lastScan = now;
        for (var session : sessions.findExpired(now, 20)) {
            try { reclaimIdleSession(session.getId(), now); }
            catch (RuntimeException failure) { report(session.getId(), failure); }
        }
        for (var session : sessions.findStaleCompleting(now, 20)) {
            try { reclamation.reclaimCompleting(session.getId(), now); }
            catch (RuntimeException failure) { report(session.getId(), failure); }
        }
    }
    public void reclaimIdleSession(Long id, Instant now) { reclamation.reclaimIdle(id, now); }
    public void reclaimStaleCompleting(Long id) { reclamation.reclaimCompleting(id, Instant.now(clock)); }
    private void report(Long id, RuntimeException failure) {
        org.slf4j.LoggerFactory.getLogger(getClass()).warn("Upload cleanup retained for retry {}", id, failure);
    }
}
