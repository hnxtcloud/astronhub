package com.iflytek.skillhub.dto.cli;

import com.iflytek.skillhub.domain.environment.EnvironmentAccess;
import java.time.Instant;

public record EnvironmentAccessView(
        String id, String organizationId, String userId,
        String coordinate, String operation, EnvironmentAccess.Status status,
        String reason, Instant createdAt, Instant expiresAt,
        String decidedBy, Instant decidedAt, String decisionReason,
        String revokedBy, Instant revokedAt, String revocationReason,
        String parentId, String delegatedBy
) {
    public static EnvironmentAccessView of(EnvironmentAccess access, EnvironmentAccess.Status status) {
        return new EnvironmentAccessView(access.getId(), access.getOrganizationId(), access.getUserId(),
                access.getCoordinate(), access.getOperation(), status,
                access.getReason(), access.getCreatedAt(), access.getExpiresAt(),
                access.getDecidedBy(), access.getDecidedAt(), access.getDecisionReason(),
                access.getRevokedBy(), access.getRevokedAt(), access.getRevocationReason(),
                access.getParentId(), access.getDelegatedBy());
    }
}
