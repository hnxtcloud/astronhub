package com.iflytek.skillhub.domain.software;

import java.time.Instant;
import java.util.Optional;

public interface SoftwarePackageReadLeaseRepository {
    SoftwarePackageReadLease save(SoftwarePackageReadLease lease);
    Optional<SoftwarePackageReadLease> findById(String id);
    void deleteById(String id);
    long countByPackageRevisionIdAndExpiresAtAfter(Long id, Instant now);
}
