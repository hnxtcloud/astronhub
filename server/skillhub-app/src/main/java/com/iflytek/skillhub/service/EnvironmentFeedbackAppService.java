package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.audit.AuditDetail;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.feedback.DeploymentReport;
import com.iflytek.skillhub.domain.feedback.EnvironmentFeedbackRepository;
import com.iflytek.skillhub.domain.feedback.ResourceBudget;
import com.iflytek.skillhub.domain.feedback.service.EnvironmentFeedbackService;
import com.iflytek.skillhub.domain.organization.OrganizationAccessGuard;
import com.iflytek.skillhub.domain.organization.OrganizationAdministrativeAction;
import com.iflytek.skillhub.domain.organization.OrganizationAuthorizationService;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingRepository;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import com.iflytek.skillhub.dto.DeploymentReceipt;
import com.iflytek.skillhub.dto.DeploymentReportRequest;
import com.iflytek.skillhub.dto.ResourceBudgetRequest;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.time.Clock;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class EnvironmentFeedbackAppService {

    private final OrganizationAccessGuard guard;
    private final OrganizationAuthorizationService authorization;
    private final OrganizationRoleBindingRepository roles;
    private final EnvironmentFeedbackRepository repository;
    private final EnvironmentFeedbackService feedback;
    private final AuditLogService audit;
    private final RequestIdAccessor requestIds;
    private final Clock clock;

    public EnvironmentFeedbackAppService(OrganizationAccessGuard guard, OrganizationAuthorizationService authorization,
                                         OrganizationRoleBindingRepository roles, EnvironmentFeedbackRepository repository,
                                         EnvironmentFeedbackService feedback, AuditLogService audit,
                                         RequestIdAccessor requestIds, Clock clock) {
        this.guard = guard;
        this.authorization = authorization;
        this.roles = roles;
        this.repository = repository;
        this.feedback = feedback;
        this.audit = audit;
        this.requestIds = requestIds;
        this.clock = clock;
    }

    @Transactional
    public DeploymentReceipt report(String organizationId, String userId, DeploymentReportRequest request) {
        var member = guard.requireCurrent(organizationId, userId);
        var incoming = new DeploymentReport(member.organizationId(), member.membershipId(), request.reportId(),
                request.deploymentId(), request.action(), request.entries(), clock.instant());
        var previous = repository.findReport(member.organizationId(), member.membershipId(), request.reportId());
        if (previous.isPresent()) {
            previous.get().requireReplay(incoming);
            return new DeploymentReceipt(request.reportId(), previous.get().getRecordedAt(), true);
        }
        var saved = repository.append(incoming);
        audit.recordOrganizationAction(userId, "ENVIRONMENT_REPORT", member.organizationId(), "DEPLOYMENT",
                request.reportId(), requestIds.current(), AuditDetail.builder().put("action", saved.getAction())
                        .put("failed", saved.failed()).put("resources", saved.getEntries().size()).build());
        return new DeploymentReceipt(saved.getReportId(), saved.getRecordedAt(), false);
    }

    @Transactional(readOnly = true)
    public EnvironmentFeedbackService.Summary summary(String organizationId, String userId) {
        authorization.requireAllowed(organizationId, userId, OrganizationAdministrativeAction.VIEW_AUDIT);
        return feedback.summary(organizationId);
    }

    @Transactional(readOnly = true)
    public EnvironmentFeedbackService.Impact impact(String organizationId, String userId, String coordinate) {
        authorization.requireAllowed(organizationId, userId, OrganizationAdministrativeAction.VIEW_AUDIT);
        return feedback.impact(organizationId, coordinate);
    }

    @Transactional
    public ResourceBudget.Terms budget(String organizationId, String userId, ResourceBudgetRequest request) {
        var member = guard.requireCurrent(organizationId, userId);
        roles.findActiveByOrganizationIdAndUserIdAndRole(member.organizationId(), member.userId(), OrganizationRole.ORG_OWNER)
                .orElseThrow(() -> new DomainForbiddenException("error.organization.permission.denied"));
        DeploymentReport.requireCoordinate(request.coordinate());
        var budget = repository.findBudget(member.organizationId(), request.coordinate())
                .orElseGet(() -> new ResourceBudget(member.organizationId(), request.coordinate()));
        budget.replace(new ResourceBudget.Terms(request.coordinate(), request.license(), request.seats(),
                request.costCenter(), request.currency(), request.unitCostMinor(), request.revision()));
        var terms = repository.saveBudget(budget).terms();
        audit.recordOrganizationAction(userId, "ENVIRONMENT_BUDGET", member.organizationId(), "RESOURCE_BUDGET",
                member.organizationId(), requestIds.current(), AuditDetail.of("budget", terms));
        return terms;
    }
}
