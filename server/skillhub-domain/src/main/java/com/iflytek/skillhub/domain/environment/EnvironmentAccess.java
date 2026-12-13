package com.iflytek.skillhub.domain.environment;

import com.iflytek.skillhub.domain.organization.OrganizationAccessSnapshot;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.util.UUID;
import java.util.regex.Pattern;

/** A single organization approval, or a one-hop delegation of that exact approval. */
@Entity
@Table(name = "environment_access")
public class EnvironmentAccess {

    public enum Status { PENDING, APPROVED, REJECTED, REVOKED, EXPIRED, INVALIDATED }

    private static final Pattern COORDINATE = Pattern.compile(
            "(?:software:|(?:skill|plugin|mcp):@[a-z0-9][a-z0-9-]{0,63}/)[a-z0-9][a-z0-9._-]{0,127}");
    private static final Instant MAX_EXPIRY = Instant.parse("9999-12-31T23:59:59.999999Z");

    @Id
    @Column(length = 36)
    private String id;
    @Column(name = "organization_id", nullable = false, length = 64)
    private String organizationId;
    @Column(name = "membership_id", nullable = false, length = 64)
    private String membershipId;
    @Column(name = "user_id", nullable = false, length = 128)
    private String userId;
    @Column(name = "organization_authority_version", nullable = false)
    private long organizationAuthorityVersion;
    @Column(name = "membership_authority_version", nullable = false)
    private long membershipAuthorityVersion;
    @Column(nullable = false, length = 256)
    private String coordinate;
    @Column(nullable = false, length = 32)
    private String operation;
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private Status status;
    @Column(nullable = false, length = 500)
    private String reason;
    @Column(name = "created_at", nullable = false)
    private Instant createdAt;
    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;
    @Column(name = "decided_by", length = 128)
    private String decidedBy;
    @Column(name = "decided_at")
    private Instant decidedAt;
    @Column(name = "decision_reason", length = 500)
    private String decisionReason;
    @Column(name = "revoked_by", length = 128)
    private String revokedBy;
    @Column(name = "revoked_at")
    private Instant revokedAt;
    @Column(name = "revocation_reason", length = 500)
    private String revocationReason;
    @Column(name = "parent_id", length = 36)
    private String parentId;
    @Column(name = "delegated_by", length = 128)
    private String delegatedBy;
    @Version
    private Long version;

    protected EnvironmentAccess() {}

    public static EnvironmentAccess request(OrganizationAccessSnapshot subject, String coordinate,
                                            String operation, String reason, Instant expiresAt, Instant now) {
        if (!validScope(coordinate, operation)) {
            throw new DomainBadRequestException("error.environment.access.scope");
        }
        if (expiresAt == null || !expiresAt.isAfter(now) || expiresAt.isAfter(MAX_EXPIRY)) {
            throw new DomainBadRequestException("error.environment.access.expiry");
        }
        EnvironmentAccess entry = new EnvironmentAccess();
        entry.id = UUID.randomUUID().toString();
        entry.organizationId = subject.organizationId();
        entry.userId = subject.userId();
        entry.membershipId = subject.membershipId();
        entry.organizationAuthorityVersion = subject.organizationAuthorityVersion();
        entry.membershipAuthorityVersion = subject.membershipAuthorityVersion();
        entry.coordinate = coordinate;
        entry.operation = operation;
        entry.reason = validateReason(reason);
        entry.createdAt = now;
        entry.expiresAt = expiresAt;
        entry.status = Status.PENDING;
        return entry;
    }

    public static boolean validScope(String coordinate, String operation) {
        return "install".equals(operation) && coordinate != null
                && COORDINATE.matcher(coordinate).matches() && !coordinate.endsWith(".");
    }

    private static String validateReason(String reason) {
        if (reason == null || reason.isBlank() || reason.length() > 500
                || reason.codePoints().anyMatch(Character::isISOControl)) {
            throw new DomainBadRequestException("error.environment.access.reason");
        }
        return reason.strip();
    }

    public void decide(String actor, boolean approve, String reason,
                       OrganizationAccessSnapshot subject, Instant now) {
        if (actor.equals(userId)) {
            throw new DomainForbiddenException("error.environment.access.self");
        }
        if (statusAt(now) != Status.PENDING || !matches(subject)) {
            throw conflict();
        }
        this.decisionReason = validateReason(reason);
        this.status = approve ? Status.APPROVED : Status.REJECTED;
        this.decidedAt = now;
        this.decidedBy = actor;
    }

    public EnvironmentAccess delegate(OrganizationAccessSnapshot actor, OrganizationAccessSnapshot recipient,
                                      Instant until, String reason, Instant now) {
        if (parentId != null || !matches(actor) || !organizationId.equals(recipient.organizationId())
                || recipient.organizationAuthorityVersion() != organizationAuthorityVersion
                || recipient.userId().equals(userId) || recipient.userId().equals(decidedBy)) {
            throw new DomainForbiddenException("error.environment.access.denied");
        }
        if (statusAt(now) != Status.APPROVED) {
            throw conflict();
        }
        if (until == null || until.isAfter(expiresAt)) {
            throw new DomainBadRequestException("error.environment.access.expiry");
        }
        EnvironmentAccess child = request(recipient, coordinate, operation, reason, until, now);
        child.status = Status.APPROVED;
        child.parentId = id;
        child.delegatedBy = actor.userId();
        return child;
    }

    public void revoke(String actor, String reason, Instant now) {
        if (status != Status.PENDING && status != Status.APPROVED) {
            throw conflict();
        }
        this.revocationReason = validateReason(reason);
        this.revokedBy = actor;
        this.revokedAt = now;
        this.status = Status.REVOKED;
    }

    public boolean involves(String actor) {
        return actor.equals(userId) || actor.equals(delegatedBy);
    }

    public boolean matches(OrganizationAccessSnapshot subject) {
        return subject != null && organizationId.equals(subject.organizationId())
                && membershipId.equals(subject.membershipId()) && userId.equals(subject.userId())
                && organizationAuthorityVersion == subject.organizationAuthorityVersion()
                && membershipAuthorityVersion == subject.membershipAuthorityVersion();
    }

    public boolean coveredBy(EnvironmentAccess parent, OrganizationAccessSnapshot source, Instant now) {
        return parent != null && parent.parentId == null && parent.id.equals(parentId)
                && parent.organizationId.equals(organizationId) && parent.userId.equals(delegatedBy)
                && parent.coordinate.equals(coordinate) && parent.operation.equals(operation)
                && !expiresAt.isAfter(parent.expiresAt) && parent.statusAt(now) == Status.APPROVED
                && parent.matches(source);
    }

    public Status statusAt(Instant now) {
        return (status == Status.PENDING || status == Status.APPROVED) && !expiresAt.isAfter(now)
                ? Status.EXPIRED : status;
    }

    private static DomainConflictException conflict() {
        return new DomainConflictException("error.environment.access.conflict");
    }

    public String getId() { return id; }
    public String getOrganizationId() { return organizationId; }
    public String getUserId() { return userId; }
    public String getCoordinate() { return coordinate; }
    public String getOperation() { return operation; }
    public String getReason() { return reason; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getExpiresAt() { return expiresAt; }
    public String getDecidedBy() { return decidedBy; }
    public Instant getDecidedAt() { return decidedAt; }
    public String getDecisionReason() { return decisionReason; }
    public String getRevokedBy() { return revokedBy; }
    public Instant getRevokedAt() { return revokedAt; }
    public String getRevocationReason() { return revocationReason; }
    public String getParentId() { return parentId; }
    public String getDelegatedBy() { return delegatedBy; }
}
