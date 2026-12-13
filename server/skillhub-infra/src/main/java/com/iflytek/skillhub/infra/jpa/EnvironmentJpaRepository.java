package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.environment.EnvironmentDocument;
import com.iflytek.skillhub.domain.environment.EnvironmentLayer;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface EnvironmentJpaRepository extends JpaRepository<EnvironmentDocument, Long> {
    Optional<EnvironmentDocument> findByOrganizationIdAndLayerAndScopeKey(
            String organizationId, EnvironmentLayer layer, String scopeKey);
}
