package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.feedback.DeploymentReport;
import com.iflytek.skillhub.domain.feedback.EnvironmentFeedbackRepository;
import com.iflytek.skillhub.domain.feedback.ResourceBudget;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.stream.Stream;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Repository;

/** Detaches each streamed report via EntityManager to avoid retaining all 30 days of receipts in the session. */
@Repository
public class JpaEnvironmentFeedbackRepositoryAdapter implements EnvironmentFeedbackRepository {

    private final DeploymentReportSpringDataRepository reports;
    private final ResourceBudgetSpringDataRepository budgets;
    private final EntityManager entities;

    JpaEnvironmentFeedbackRepositoryAdapter(DeploymentReportSpringDataRepository reports,
                                            ResourceBudgetSpringDataRepository budgets, EntityManager entities) {
        this.reports = reports;
        this.budgets = budgets;
        this.entities = entities;
    }

    @Override
    public Optional<DeploymentReport> findReport(String organizationId, String membershipId, String reportId) {
        return reports.findByOrganizationIdAndMembershipIdAndReportId(organizationId, membershipId, reportId);
    }

    @Override
    public DeploymentReport append(DeploymentReport report) {
        try {
            return reports.saveAndFlush(report);
        } catch (DataIntegrityViolationException concurrentReport) {
            throw new DomainConflictException("error.request.conflict");
        }
    }

    @Override
    public Stream<DeploymentReport> recent(String organizationId, Instant since) {
        return reports.streamByOrganizationIdAndRecordedAtGreaterThanEqualOrderByRecordedAtDescIdDesc(
                organizationId, since).peek(entities::detach);
    }

    @Override
    public Optional<ResourceBudget> findBudget(String organizationId, String coordinate) {
        return budgets.findByOrganizationIdAndCoordinate(organizationId, coordinate);
    }

    @Override
    public ResourceBudget saveBudget(ResourceBudget budget) {
        try {
            return budgets.saveAndFlush(budget);
        } catch (DataIntegrityViolationException concurrentCreation) {
            throw new DomainConflictException("error.request.conflict");
        }
    }

    @Override
    public List<ResourceBudget> budgets(String organizationId, int limit) {
        return budgets.findByOrganizationIdOrderByCoordinate(organizationId, PageRequest.of(0, limit));
    }
}
