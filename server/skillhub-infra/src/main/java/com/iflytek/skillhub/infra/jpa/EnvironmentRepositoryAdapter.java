package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.environment.EnvironmentDocument;
import com.iflytek.skillhub.domain.environment.EnvironmentLayer;
import com.iflytek.skillhub.domain.environment.EnvironmentRepository;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import java.util.Optional;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Repository;

@Repository
public class EnvironmentRepositoryAdapter implements EnvironmentRepository {
    private final EnvironmentJpaRepository documents;

    public EnvironmentRepositoryAdapter(EnvironmentJpaRepository documents) {
        this.documents = documents;
    }

    @Override
    public Optional<EnvironmentDocument> find(String organizationId, EnvironmentLayer layer, String key) {
        return documents.findByOrganizationIdAndLayerAndScopeKey(organizationId, layer, key);
    }

    @Override
    public EnvironmentDocument save(EnvironmentDocument document) {
        try {
            return documents.saveAndFlush(document);
        } catch (DataIntegrityViolationException duplicate) {
            throw new DomainConflictException("error.environment.stale");
        }
    }
}
