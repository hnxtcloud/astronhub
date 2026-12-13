package com.iflytek.skillhub.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.feedback.DeploymentReport;
import com.iflytek.skillhub.domain.feedback.EnvironmentFeedbackRepository;
import com.iflytek.skillhub.domain.feedback.ResourceBudget;
import com.iflytek.skillhub.domain.feedback.service.EnvironmentFeedbackService;
import com.iflytek.skillhub.domain.organization.OrganizationAccessGuard;
import com.iflytek.skillhub.domain.organization.OrganizationAccessSnapshot;
import com.iflytek.skillhub.domain.organization.OrganizationAdministrativeAction;
import com.iflytek.skillhub.domain.organization.OrganizationAuthorizationService;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBinding;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingRepository;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import com.iflytek.skillhub.dto.DeploymentReportRequest;
import com.iflytek.skillhub.dto.ResourceBudgetRequest;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class EnvironmentFeedbackAppServiceTest {

    private static final Instant NOW = Instant.parse("2026-03-01T12:00:00Z");
    private static final String REPORT_ID = UUID.randomUUID().toString();
    private static final String DEPLOYMENT = UUID.randomUUID().toString();
    private final OrganizationAccessGuard guard = mock(OrganizationAccessGuard.class);
    private final OrganizationAuthorizationService authorization = mock(OrganizationAuthorizationService.class);
    private final OrganizationRoleBindingRepository roles = mock(OrganizationRoleBindingRepository.class);
    private final EnvironmentFeedbackRepository repository = mock(EnvironmentFeedbackRepository.class);
    private final EnvironmentFeedbackService feedback = mock(EnvironmentFeedbackService.class);
    private final AuditLogService audit = mock(AuditLogService.class);
    private final RequestIdAccessor ids = mock(RequestIdAccessor.class);
    private final EnvironmentFeedbackAppService service = new EnvironmentFeedbackAppService(
            guard, authorization, roles, repository, feedback, audit, ids, Clock.fixed(NOW, ZoneOffset.UTC));
    private final DeploymentReportRequest request = new DeploymentReportRequest(REPORT_ID, DEPLOYMENT, "setup", List.of());
    private final ResourceBudgetRequest budget = new ResourceBudgetRequest(
            "software:editor", "internal", 1, "engineering", "CNY", 2000L, 0L);

    @Test
    void reportUsesAuthenticatedMembershipAndAuditsOnlyOnce() {
        activeMember();
        var prior = new DeploymentReport("org", "membership", REPORT_ID, DEPLOYMENT, "setup", List.of(), NOW);
        when(repository.append(any())).thenAnswer(invocation -> invocation.getArgument(0));
        assertThat(service.report("org", "user", request).replayed()).isFalse();
        verify(repository).findReport("org", "membership", REPORT_ID);
        when(repository.findReport("org", "membership", REPORT_ID)).thenReturn(Optional.of(prior));
        assertThat(service.report("org", "user", request).replayed()).isTrue();
        var different = new DeploymentReportRequest(REPORT_ID, DEPLOYMENT, "sync", List.of());
        assertThatThrownBy(() -> service.report("org", "user", different)).isInstanceOf(DomainConflictException.class);
        verify(audit).recordOrganizationAction(eq("user"), eq("ENVIRONMENT_REPORT"), eq("org"),
                eq("DEPLOYMENT"), eq(REPORT_ID), eq("trace"), anyString());
    }

    @Test
    void inactiveOrForeignMemberCannotSubmitOrManageBudget() {
        when(guard.requireCurrent("other", "user")).thenThrow(denied());
        assertThatThrownBy(() -> service.report("other", "user", request)).isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> service.budget("other", "user", budget)).isInstanceOf(DomainForbiddenException.class);
        verifyNoInteractions(repository, roles, feedback, audit);
    }

    @Test
    void bothReadEndpointsRequireOrganizationAuditPermission() {
        doThrow(denied()).when(authorization).requireAllowed("org", "user", OrganizationAdministrativeAction.VIEW_AUDIT);
        assertThatThrownBy(() -> service.summary("org", "user")).isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> service.impact("org", "user", "software:editor"))
                .isInstanceOf(DomainForbiddenException.class);
        verifyNoInteractions(repository, feedback);
    }

    @Test
    void onlyOrganizationOwnerCanSetTheBudget() {
        activeMember();
        assertThatThrownBy(() -> service.budget("org", "user", budget)).isInstanceOf(DomainForbiddenException.class);
        verifyNoInteractions(repository, audit);
        var owner = OrganizationRoleBinding.grant("org", "user", OrganizationRole.ORG_OWNER, "admin", NOW);
        when(roles.findActiveByOrganizationIdAndUserIdAndRole("org", "user", OrganizationRole.ORG_OWNER))
                .thenReturn(Optional.of(owner));
        when(repository.saveBudget(any(ResourceBudget.class))).thenAnswer(invocation -> invocation.getArgument(0));
        assertThat(service.budget("org", "user", budget).costCenter()).isEqualTo("engineering");
        verify(audit).recordOrganizationAction(eq("user"), eq("ENVIRONMENT_BUDGET"), eq("org"),
                eq("RESOURCE_BUDGET"), eq("org"), eq("trace"), anyString());
    }

    private void activeMember() {
        when(guard.requireCurrent("org", "user"))
                .thenReturn(new OrganizationAccessSnapshot("org", "membership", "user", 1, 2));
        when(ids.current()).thenReturn("trace");
    }

    private static DomainForbiddenException denied() {
        return new DomainForbiddenException("error.organization.permission.denied");
    }
}
