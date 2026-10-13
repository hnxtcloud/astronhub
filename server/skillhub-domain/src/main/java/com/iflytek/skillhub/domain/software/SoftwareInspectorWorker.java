package com.iflytek.skillhub.domain.software;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** Last authenticated capability report; reports expire after three minutes. */
@Entity
@Table(name = "software_inspector_worker")
public class SoftwareInspectorWorker {
    @Id
    @Column(name = "worker_id", length = 200)
    private String workerId;
    @Column(name = "max_concurrent_inspections", nullable = false)
    private int maxConcurrentInspections;
    @Column(name = "memory_limit_bytes", nullable = false)
    private long memoryLimitBytes;
    @Column(name = "reported_policy_revision", nullable = false)
    private long reportedPolicyRevision;
    @Column(name = "last_seen_at", nullable = false)
    private Instant lastSeenAt;
    @Column(name = "tool_manifest", nullable = false, length = 16000)
    private String toolManifest;

    @Column(name = "cache_limit_bytes", nullable = false)
    private long cacheLimitBytes;

    public long getCacheLimitBytes() { return cacheLimitBytes; }

    protected SoftwareInspectorWorker() { }

    public SoftwareInspectorWorker(String workerId, int maxConcurrentInspections, long memoryLimitBytes,
                                   long reportedPolicyRevision, Instant lastSeenAt, String toolManifest, long cacheLimitBytes) {
        this.cacheLimitBytes = cacheLimitBytes;
        this.workerId = workerId;
        this.maxConcurrentInspections = maxConcurrentInspections;
        this.memoryLimitBytes = memoryLimitBytes;
        this.reportedPolicyRevision = reportedPolicyRevision;
        this.lastSeenAt = lastSeenAt;
        this.toolManifest = toolManifest;
    }
    public String getWorkerId() { return workerId; }
    public int getMaxConcurrentInspections() { return maxConcurrentInspections; }
    public long getMemoryLimitBytes() { return memoryLimitBytes; }
    public long getReportedPolicyRevision() { return reportedPolicyRevision; }
    public Instant getLastSeenAt() { return lastSeenAt; }
    public String getToolManifest() { return toolManifest; }
    public boolean isOnline(Instant now) { return lastSeenAt.isAfter(now.minusSeconds(180)); }
}
