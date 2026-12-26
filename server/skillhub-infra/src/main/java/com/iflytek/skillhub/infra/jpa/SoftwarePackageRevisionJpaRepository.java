package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevisionRepository;
import com.iflytek.skillhub.domain.software.SoftwarePackageStatus;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

/** Uses SQL row locks to serialize storage changes and deletion of a package revision. */
@Repository
public interface SoftwarePackageRevisionJpaRepository
        extends JpaRepository<SoftwarePackageRevision, Long>, SoftwarePackageRevisionRepository {

    @Override
    @org.springframework.data.jpa.repository.Query("select p.applicationId from SoftwarePackageRevision p where p.id = :id")
    Optional<Long> findApplicationIdById(@org.springframework.data.repository.query.Param("id") Long id);

    @Override
    @org.springframework.data.jpa.repository.Query(value = "SELECT * FROM software_package_revision WHERE id = :id FOR UPDATE", nativeQuery = true)
    Optional<SoftwarePackageRevision> findLockedById(@org.springframework.data.repository.query.Param("id") Long id);

    @Override
    @org.springframework.data.jpa.repository.Query(value = """
            SELECT * FROM software_package_revision
            WHERE release_id = :releaseId AND sha256 = :sha256
            FOR UPDATE
            """, nativeQuery = true)
    Optional<SoftwarePackageRevision> findLockedByReleaseIdAndSha256(
            @org.springframework.data.repository.query.Param("releaseId") Long releaseId,
            @org.springframework.data.repository.query.Param("sha256") String sha256);

    @Override
    boolean existsByReleaseIdAndStatusAndCreatedByAndByteSize(
            Long releaseId, SoftwarePackageStatus status, String createdBy, long byteSize);

    @Override
    List<SoftwarePackageRevision> findByReleaseIdOrderByIdDesc(Long releaseId);

    @Override
    List<SoftwarePackageRevision> findByApplicationIdIn(List<Long> applicationIds);

    @Override
    List<SoftwarePackageRevision> findByApplicationId(Long applicationId);

    /**
     * Deleted and in-progress-deletion rows are historical tombstones. They must not reserve a
     * content hash, otherwise a package cannot be uploaded again after its old object is removed.
     */
    @Override
    @org.springframework.data.jpa.repository.Query(value = """
            SELECT EXISTS (
                SELECT 1 FROM software_package_revision
                WHERE application_id = :applicationId
                  AND sha256 = :sha256
                  AND status NOT IN ('DELETING', 'DELETED')
            )
            """, nativeQuery = true)
    boolean existsByApplicationIdAndSha256(
            @org.springframework.data.repository.query.Param("applicationId") Long applicationId,
            @org.springframework.data.repository.query.Param("sha256") String sha256);

    @Override
    @org.springframework.data.jpa.repository.Query(value = """
            SELECT * FROM software_package_revision
            WHERE application_id = :applicationId
              AND sha256 = :sha256
              AND status NOT IN ('DELETING', 'DELETED')
            ORDER BY id DESC
            LIMIT 1
            """, nativeQuery = true)
    Optional<SoftwarePackageRevision> findByApplicationIdAndSha256(
            @org.springframework.data.repository.query.Param("applicationId") Long applicationId,
            @org.springframework.data.repository.query.Param("sha256") String sha256);

    @Override
    long countByApplicationId(Long applicationId);
}
