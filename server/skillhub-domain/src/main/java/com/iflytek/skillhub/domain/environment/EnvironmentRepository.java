package com.iflytek.skillhub.domain.environment;

import java.util.Optional;

public interface EnvironmentRepository {
    Optional<EnvironmentDocument> find(String organizationId, EnvironmentLayer layer, String key);
    EnvironmentDocument save(EnvironmentDocument document);
}
