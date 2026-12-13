package com.iflytek.skillhub.domain.environment;

import com.iflytek.skillhub.domain.organization.OrganizationMembership;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

/** All lookups include the tenant. Decision and delegation locks live until transaction commit. */
public interface EnvironmentAccessRepository {

    EnvironmentAccess save(EnvironmentAccess access);

    Optional<EnvironmentAccess> findByOrganizationIdAndId(String organizationId, String id);

    Optional<EnvironmentAccess> lockAccess(String organizationId, String id);

    Optional<OrganizationMembership> lockSubject(String organizationId, String membershipId);

    List<EnvironmentAccess> findOutstanding(String organizationId, String userId, String coordinate,
                                            String operation, Collection<EnvironmentAccess.Status> states,
                                            Instant now);

    Page<EnvironmentAccess> list(String organizationId, String actor, boolean mine, boolean pending,
                                 EnvironmentAccess.Status pendingStatus, Instant now, Pageable pageable);

    int revokeDelegations(String organizationId, String parentId, String actor, String reason, Instant now,
                          EnvironmentAccess.Status approved, EnvironmentAccess.Status revoked);
}
