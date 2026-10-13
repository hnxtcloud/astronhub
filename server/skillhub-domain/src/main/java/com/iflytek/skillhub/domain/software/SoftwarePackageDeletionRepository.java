package com.iflytek.skillhub.domain.software;

import java.util.List;
import java.util.Optional;

public interface SoftwarePackageDeletionRepository {
    SoftwarePackageDeletion save(SoftwarePackageDeletion job);
    Optional<SoftwarePackageDeletion> findById(Long id);
    List<SoftwarePackageDeletion> findTop20ByCompletedAtIsNullOrderByRequestedAtAsc();
}
