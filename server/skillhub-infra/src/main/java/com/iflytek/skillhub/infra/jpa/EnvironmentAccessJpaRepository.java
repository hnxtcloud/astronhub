package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.environment.EnvironmentAccess;
import com.iflytek.skillhub.domain.environment.EnvironmentAccessRepository;
import com.iflytek.skillhub.domain.organization.OrganizationMembership;
import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EnvironmentAccessJpaRepository
        extends JpaRepository<EnvironmentAccess, String>, EnvironmentAccessRepository {

    @Override
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select a from EnvironmentAccess a where a.organizationId = :org and a.id = :id")
    Optional<EnvironmentAccess> lockAccess(@Param("org") String organizationId, @Param("id") String id);

    @Override
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select m from OrganizationMembership m where m.organizationId = :org and m.id = :membership")
    Optional<OrganizationMembership> lockSubject(@Param("org") String organizationId,
                                                  @Param("membership") String membershipId);

    @Override
    @Query("""
            select a from EnvironmentAccess a where a.organizationId = :org and a.userId = :subject
              and a.coordinate = :coordinate and a.operation = :operation
              and a.status in :states and a.expiresAt > :now
            """)
    List<EnvironmentAccess> findOutstanding(@Param("org") String organizationId,
                                            @Param("subject") String userId,
                                            @Param("coordinate") String coordinate,
                                            @Param("operation") String operation,
                                            @Param("states") Collection<EnvironmentAccess.Status> states,
                                            @Param("now") Instant now);

    @Override
    @Query("""
            select a from EnvironmentAccess a where a.organizationId = :org
              and (:mine = false or a.userId = :actor or a.delegatedBy = :actor)
              and (:pending = false or (a.status = :pendingStatus and a.expiresAt > :now
                and exists (select m.id from OrganizationMembership m, Organization o
                    where m.id = a.membershipId and m.organizationId = a.organizationId
                      and m.userId = a.userId and m.authorityVersion = a.membershipAuthorityVersion
                      and o.id = a.organizationId and o.authorityVersion = a.organizationAuthorityVersion)))
            order by a.createdAt desc, a.id desc
            """)
    Page<EnvironmentAccess> list(@Param("org") String organizationId, @Param("actor") String actor,
                                 @Param("mine") boolean mine, @Param("pending") boolean pending,
                                 @Param("pendingStatus") EnvironmentAccess.Status pendingStatus,
                                 @Param("now") Instant now, Pageable pageable);

    @Override
    @Modifying(flushAutomatically = true)
    @Query("""
            update EnvironmentAccess a set a.status = :revoked, a.revokedBy = :actor, a.revokedAt = :now,
              a.revocationReason = :reason, a.version = a.version + 1
            where a.organizationId = :org and a.parentId = :parent and a.status = :approved
            """)
    int revokeDelegations(@Param("org") String organizationId, @Param("parent") String parentId,
                          @Param("actor") String actor, @Param("reason") String reason,
                          @Param("now") Instant now, @Param("approved") EnvironmentAccess.Status approved,
                          @Param("revoked") EnvironmentAccess.Status revoked);
}
