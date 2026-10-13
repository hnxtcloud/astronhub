package com.iflytek.skillhub.domain.software;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** Persisted deployment declaration reported by a serving backend, never inferred from a reader. */
@Entity
@Table(name = "software_service_node")
public class SoftwareServiceNode {
    @Id
    @Column(name = "node_id", length = 200)
    private String nodeId;
    @Column(name = "request_body_limit_bytes", nullable = false)
    private long requestBodyLimitBytes;
    @Column(name = "reported_policy_revision", nullable = false)
    private long reportedPolicyRevision;
    @Column(name = "last_seen_at", nullable = false)
    private Instant lastSeenAt;

    protected SoftwareServiceNode() { }
    public SoftwareServiceNode(String nodeId, long requestBodyLimitBytes, long reportedPolicyRevision,
                               Instant lastSeenAt) {
        this.nodeId = nodeId;
        this.requestBodyLimitBytes = requestBodyLimitBytes;
        this.reportedPolicyRevision = reportedPolicyRevision;
        this.lastSeenAt = lastSeenAt;
    }
    public String getNodeId() { return nodeId; }
    public long getRequestBodyLimitBytes() { return requestBodyLimitBytes; }
    public long getReportedPolicyRevision() { return reportedPolicyRevision; }
    public Instant getLastSeenAt() { return lastSeenAt; }
    public boolean isOnline(Instant now) { return lastSeenAt.isAfter(now.minusSeconds(15)); }
}
