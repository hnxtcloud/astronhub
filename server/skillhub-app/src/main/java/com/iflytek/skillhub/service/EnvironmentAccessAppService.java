package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.audit.AuditDetail;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.environment.EnvironmentAccess;
import com.iflytek.skillhub.domain.environment.EnvironmentAccess.Status;
import com.iflytek.skillhub.domain.environment.EnvironmentAccessRepository;
import com.iflytek.skillhub.domain.organization.OrganizationAccessGuard;
import com.iflytek.skillhub.domain.organization.OrganizationAccessSnapshot;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingRepository;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.dto.PageResponse;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessDelegation;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessRequest;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessView;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.time.Clock;
import java.time.Instant;
import java.util.Set;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Organization approvals add a policy condition. Catalog and namespace checks remain independent. */
@Service
@Transactional(readOnly = true)
public class EnvironmentAccessAppService {

    private final EnvironmentAccessRepository access;
    private final OrganizationAccessGuard guard;
    private final OrganizationRoleBindingRepository roles;
    private final AuditLogService audit;
    private final RequestIdAccessor requestIds;
    private final Clock clock;

    public EnvironmentAccessAppService(EnvironmentAccessRepository access, OrganizationAccessGuard guard,
                                       OrganizationRoleBindingRepository roles, AuditLogService audit,
                                       RequestIdAccessor requestIds, Clock clock) {
        this.access = access;
        this.guard = guard;
        this.roles = roles;
        this.audit = audit;
        this.requestIds = requestIds;
        this.clock = clock;
    }

    public boolean canUse(String orgId, String userId, String coordinate, String operation) {
        var subject = guard.requireCurrent(orgId, userId);
        if (!EnvironmentAccess.validScope(coordinate, operation)) {
            return false;
        }
        Instant now = clock.instant();
        return access.findOutstanding(orgId, userId, coordinate, operation, Set.of(Status.APPROVED), now)
                .stream().anyMatch(grant -> grant.getCoordinate().equals(coordinate)
                        && grant.getOperation().equals(operation)
                        && grant.statusAt(now) == Status.APPROVED && valid(grant, subject, now));
    }

    @Transactional
    public EnvironmentAccessView request(String orgId, String actor, EnvironmentAccessRequest input) {
        var subject = guard.requireCurrent(orgId, actor);
        lockSubject(subject);
        Instant now = clock.instant();
        var entry = EnvironmentAccess.request(subject, input.coordinate(), input.operation(),
                input.reason(), input.expiresAt(), now);
        return create(entry, subject, actor, "REQUESTED", now);
    }

    @Transactional
    public EnvironmentAccessView decide(String orgId, String actor, String id, boolean approve, String reason) {
        guard.requireCurrent(orgId, actor);
        requireOwner(orgId, actor);
        var entry = locked(orgId, id);
        var subject = currentSubject(orgId, entry.getUserId());
        Instant now = clock.instant();
        entry.decide(actor, approve, reason, subject, now);
        return persist(entry, actor, approve ? "APPROVED" : "REJECTED", now, 0);
    }

    @Transactional
    public EnvironmentAccessView delegate(String orgId, String actor, String id, EnvironmentAccessDelegation input) {
        var source = guard.requireCurrent(orgId, actor);
        var entry = locked(orgId, id);
        if (!entry.matches(source) || entry.getParentId() != null) {
            throw denied();
        }
        String userId = input.userId();
        if (userId == null || userId.isBlank() || userId.length() > 128 || !userId.equals(userId.strip())) {
            throw new DomainBadRequestException("error.environment.access.recipient");
        }
        var recipient = guard.requireCurrent(orgId, userId);
        lockSubject(recipient);
        Instant now = clock.instant();
        var child = entry.delegate(source, recipient, input.expiresAt(), input.reason(), now);
        return create(child, recipient, actor, "DELEGATED", now);
    }

    @Transactional
    public EnvironmentAccessView revoke(String orgId, String actor, String id, String reason) {
        guard.requireCurrent(orgId, actor);
        var entry = locked(orgId, id);
        requireParticipantOrOwner(entry, actor);
        Instant now = clock.instant();
        entry.revoke(actor, reason, now);
        int count = entry.getParentId() == null
                ? access.revokeDelegations(orgId, id, actor, entry.getRevocationReason(), now,
                        Status.APPROVED, Status.REVOKED) : 0;
        return persist(entry, actor, "REVOKED", now, count);
    }

    public EnvironmentAccessView status(String orgId, String actor, String id) {
        guard.requireCurrent(orgId, actor);
        var entry = access.findByOrganizationIdAndId(orgId, id).orElseThrow(this::notFound);
        requireParticipantOrOwner(entry, actor);
        return view(entry, clock.instant());
    }

    public PageResponse<EnvironmentAccessView> list(String orgId, String actor, String scope, int page, int size) {
        guard.requireCurrent(orgId, actor);
        if (!Set.of("mine", "all", "pending").contains(scope) || page < 0 || size < 1
                || size > 100 || (long) page * size > Integer.MAX_VALUE) {
            throw new DomainBadRequestException("error.environment.access.list");
        }
        boolean mine = "mine".equals(scope);
        if (!mine) {
            requireOwner(orgId, actor);
        }
        Instant now = clock.instant();
        return PageResponse.from(access.list(orgId, actor, mine, "pending".equals(scope),
                Status.PENDING, now, PageRequest.of(page, size)).map(entry -> view(entry, now)));
    }

    private EnvironmentAccessView view(EnvironmentAccess entry, Instant now) {
        Status status = entry.statusAt(now);
        if ((status == Status.APPROVED || status == Status.PENDING)
                && !valid(entry, currentSubject(entry.getOrganizationId(), entry.getUserId()), now)) {
            status = Status.INVALIDATED;
        }
        return EnvironmentAccessView.of(entry, status);
    }

    private boolean valid(EnvironmentAccess entry, OrganizationAccessSnapshot subject, Instant now) {
        if (!entry.matches(subject)) {
            return false;
        }
        if (entry.getParentId() == null) {
            return true;
        }
        var parent = access.findByOrganizationIdAndId(entry.getOrganizationId(), entry.getParentId());
        return parent.isPresent() && entry.coveredBy(parent.get(),
                currentSubject(entry.getOrganizationId(), entry.getDelegatedBy()), now);
    }

    private OrganizationAccessSnapshot currentSubject(String orgId, String userId) {
        try {
            return guard.requireCurrent(orgId, userId);
        } catch (DomainForbiddenException unavailable) {
            return null;
        }
    }

    private EnvironmentAccess locked(String orgId, String id) {
        return access.lockAccess(orgId, id).orElseThrow(this::notFound);
    }

    // Serialize new grants to the same membership, even when no request exists yet.
    private void lockSubject(OrganizationAccessSnapshot subject) {
        access.lockSubject(subject.organizationId(), subject.membershipId())
                .orElseThrow(EnvironmentAccessAppService::denied);
    }

    private EnvironmentAccessView create(EnvironmentAccess entry, OrganizationAccessSnapshot subject,
                                         String actor, String action, Instant now) {
        var outstanding = access.findOutstanding(entry.getOrganizationId(), entry.getUserId(),
                entry.getCoordinate(), entry.getOperation(), Set.of(Status.PENDING, Status.APPROVED), now);
        if (outstanding.stream().anyMatch(existing -> valid(existing, subject, now))) {
            throw new DomainConflictException("error.environment.access.duplicate");
        }
        return persist(entry, actor, action, now, 0);
    }

    private EnvironmentAccessView persist(EnvironmentAccess entry, String actor, String action, Instant now,
                                          int revokedDelegations) {
        var saved = access.save(entry);
        String detail = AuditDetail.builder().put("userId", saved.getUserId())
                .put("coordinate", saved.getCoordinate()).put("operation", saved.getOperation())
                .put("expiresAt", saved.getExpiresAt().toString()).put("parentId", saved.getParentId())
                .put("revokedDelegations", revokedDelegations > 0 ? revokedDelegations : null).build();
        audit.recordOrganizationAction(actor, "ENVIRONMENT_ACCESS_" + action, saved.getOrganizationId(),
                "ENVIRONMENT_ACCESS", saved.getId(), requestIds.current(), detail);
        return EnvironmentAccessView.of(saved, saved.statusAt(now));
    }

    private void requireParticipantOrOwner(EnvironmentAccess entry, String actor) {
        if (!entry.involves(actor)) {
            requireOwner(entry.getOrganizationId(), actor);
        }
    }

    private void requireOwner(String orgId, String actor) {
        roles.findActiveByOrganizationIdAndUserIdAndRole(orgId, actor, OrganizationRole.ORG_OWNER)
                .orElseThrow(EnvironmentAccessAppService::denied);
    }

    private static DomainForbiddenException denied() {
        return new DomainForbiddenException("error.environment.access.denied");
    }

    private DomainNotFoundException notFound() {
        return new DomainNotFoundException("error.environment.access.missing");
    }
}
