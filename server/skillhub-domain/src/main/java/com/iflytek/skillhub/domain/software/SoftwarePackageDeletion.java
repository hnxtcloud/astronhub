package com.iflytek.skillhub.domain.software;

import jakarta.persistence.*;
import java.time.Instant;

/** Durable deletion request and retained audit tombstone; storage failures keep it pending. */
@Entity
@Table(name = "software_package_deletion")
public class SoftwarePackageDeletion {
    @Id private Long packageRevisionId;
    @Column(nullable = false, length = 64) private String sha256;
    @Column(nullable = false) private long byteSize;
    @Column(nullable = false, length = 128) private String requestedBy;
    @Column(nullable = false, length = 512) private String reason;
    @Column(nullable = false) private Instant requestedAt;
    private Instant completedAt;
    @Column(length = 512) private String lastError;
    @Version private long entityVersion;

    protected SoftwarePackageDeletion() { }
    public SoftwarePackageDeletion(SoftwarePackageRevision revision, String actor, String reason, Instant now) {
        packageRevisionId = revision.getId(); sha256 = revision.getSha256(); byteSize = revision.getByteSize();
        requestedBy = actor; this.reason = reason; requestedAt = now;
    }
    public Long getPackageRevisionId() { return packageRevisionId; }
    public String getSha256() { return sha256; }
    public long getByteSize() { return byteSize; }
    public String getRequestedBy() { return requestedBy; }
    public String getReason() { return reason; }
    public Instant getRequestedAt() { return requestedAt; }
    public Instant getCompletedAt() { return completedAt; }
    public String getLastError() { return lastError; }
    public void complete(Instant now) { completedAt = now; lastError = null; }
    public void failed() { lastError = "Storage deletion failed; retained for retry"; }
}
