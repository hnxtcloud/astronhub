package com.iflytek.skillhub.repository;

import com.iflytek.skillhub.dto.software.SoftwareSettingsImpactResponse;
import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Scalar JPQL avoids taking the domain account's admission lock for a non-binding preview. */
@Repository
public class SoftwareSettingsImpactQueryRepository {
    private final EntityManager entityManager;
    public SoftwareSettingsImpactQueryRepository(EntityManager entityManager) { this.entityManager = entityManager; }
    @Transactional(readOnly = true)
    public SoftwareSettingsImpactResponse preview(long quotaBytes) {
        var rows = entityManager.createQuery("SELECT a.usedBytes, a.reservedBytes FROM SoftwareStorageAccount a WHERE a.id = 1", Object[].class)
                .getResultList();
        if (rows.isEmpty()) { return new SoftwareSettingsImpactResponse(false, 0, 0, 0, 0); }
        long used = ((Number) rows.getFirst()[0]).longValue();
        long reserved = ((Number) rows.getFirst()[1]).longValue();
        long committed = Math.addExact(used, reserved);
        // Invalid negative candidates still receive field violations without arithmetic overflow.
        long quota = Math.max(0, quotaBytes);
        return new SoftwareSettingsImpactResponse(true, used, reserved,
                Math.max(0, quota - committed), Math.max(0, committed - quota));
    }
}
