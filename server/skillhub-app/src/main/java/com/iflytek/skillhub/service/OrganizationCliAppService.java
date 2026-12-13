package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.audit.AuditDetail;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.organization.OrganizationAdministrativeAction;
import com.iflytek.skillhub.domain.organization.OrganizationAuthorizationService;
import com.iflytek.skillhub.domain.organization.OrganizationMembershipRepository;
import com.iflytek.skillhub.domain.organization.OrganizationMembershipService;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingRepository;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingService;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.dto.cli.OrganizationMemberView;
import com.iflytek.skillhub.dto.cli.OrganizationRoleView;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Uses the same membership and role transition rules as the organization domain. */
@Service
@Transactional(readOnly = true)
public class OrganizationCliAppService {
    private final OrganizationMembershipService members;
    private final OrganizationRoleBindingService roles;
    private final OrganizationAuthorizationService authorization;
    private final OrganizationMembershipRepository memberships;
    private final OrganizationRoleBindingRepository bindings;
    private final RequestIdAccessor requestIds;
    private final AuditLogService audit;
    private final Clock clock;

    public OrganizationCliAppService(OrganizationMembershipService members, OrganizationRoleBindingService roles,
            OrganizationAuthorizationService authorization, OrganizationMembershipRepository memberships,
            OrganizationRoleBindingRepository bindings, RequestIdAccessor requestIds, AuditLogService audit, Clock clock) {
        this.members = members;
        this.roles = roles;
        this.authorization = authorization;
        this.memberships = memberships;
        this.bindings = bindings;
        this.requestIds = requestIds;
        this.audit = audit;
        this.clock = clock;
    }

    public OrganizationMemberView member(String org, String actor, String userId) {
        authorization.requireAllowed(org, actor, OrganizationAdministrativeAction.VIEW_MEMBERS);
        return OrganizationMemberView.of(memberships.findCurrentByOrganizationIdAndUserId(org, userId)
                .orElseThrow(() -> new DomainNotFoundException("error.organization.membership.not-found")));
    }

    public List<OrganizationRoleView> roles(String org, String actor, String userId) {
        authorization.requireAllowed(org, actor, OrganizationAdministrativeAction.VIEW_ORGANIZATION_ROLES);
        return bindings.findActiveByOrganizationIdAndUserId(org, userId).stream().map(OrganizationRoleView::of).toList();
    }

    public enum MemberAction { ADD, SUSPEND, REACTIVATE }

    @Transactional
    public OrganizationMemberView changeMember(String org, String actor, MemberAction action, String target) {
        Instant now = clock.instant();
        var changed = switch (action) {
            case ADD -> members.addManualMember(org, target, actor, now);
            case SUSPEND -> members.suspend(org, target, actor, now);
            case REACTIVATE -> members.reactivate(org, target, actor, now);
        };
        audit.recordOrganizationAction(actor, "ORG_MEMBER_" + action, org, "MEMBERSHIP", changed.getId(),
                requestIds.current(), AuditDetail.of("userId", changed.getUserId(), "status", changed.getStatus()));
        return OrganizationMemberView.of(changed);
    }

    @Transactional
    public OrganizationRoleView changeRole(String org, String actor, String userId, OrganizationRole role, String bindingId) {
        if (bindingId == null ? userId == null || userId.isBlank() || role == null : userId != null || role != null) {
            throw new DomainBadRequestException("error.environment.invalid");
        }
        var changed = bindingId == null
                ? roles.grant(org, userId, role, actor, clock.instant())
                : roles.revoke(org, bindingId, actor, clock.instant());
        audit.recordOrganizationAction(actor, bindingId == null ? "ORG_ROLE_GRANTED" : "ORG_ROLE_REVOKED", org,
                "ROLE_BINDING", changed.getId(), requestIds.current(),
                AuditDetail.of("userId", changed.getUserId(), "role", changed.getRole()));
        return OrganizationRoleView.of(changed);
    }
}
