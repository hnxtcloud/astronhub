package com.iflytek.skillhub.domain.software;

import jakarta.persistence.*;
import java.time.Instant;

/** Short renewable lease protects a live storage stream; crashed readers expire. */
@Entity
@Table(name = "software_package_read_lease")
public class SoftwarePackageReadLease {
    @Id @Column(length = 36) private String id;
    @Column(nullable = false) private Long packageRevisionId;
    @Column(nullable = false) private Instant expiresAt;
    protected SoftwarePackageReadLease() { }
    public SoftwarePackageReadLease(String id, Long packageRevisionId, Instant expiresAt) {
        this.id = id; this.packageRevisionId = packageRevisionId; this.expiresAt = expiresAt;
    }
    public String getId() { return id; }
    public Long getPackageRevisionId() { return packageRevisionId; }
    public Instant getExpiresAt() { return expiresAt; }
    public void renew(Instant deadline) { expiresAt = deadline; }
}
