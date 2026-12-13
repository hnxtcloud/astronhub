package com.iflytek.skillhub.domain.feedback;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;

public interface EnvironmentFeedbackRepository {

    Optional<DeploymentReport> findReport(String organizationId, String membershipId, String reportId);

    DeploymentReport append(DeploymentReport report);

    /** Tenant-scoped newest-first stream. Closing it releases the underlying result set. */
    Stream<DeploymentReport> recent(String organizationId, Instant since);

    Optional<ResourceBudget> findBudget(String organizationId, String coordinate);

    ResourceBudget saveBudget(ResourceBudget budget);

    List<ResourceBudget> budgets(String organizationId, int limit);
}
