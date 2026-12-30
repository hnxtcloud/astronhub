package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwareApplication;
import com.iflytek.skillhub.domain.software.SoftwareApplicationRepository;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface SoftwareApplicationJpaRepository
        extends JpaRepository<SoftwareApplication, Long>, SoftwareApplicationRepository {
    @Query(value = "SELECT * FROM software_application WHERE id = :id AND deleted_at IS NULL FOR UPDATE", nativeQuery = true)
    java.util.Optional<SoftwareApplication> findLockedById(@Param("id") Long id);

    // A download changes neither the catalog's update order nor the profile's edit version.
    @Override
    @Modifying
    @Query("update SoftwareApplication a set a.downloadCount = a.downloadCount + 1 where a.id = :id")
    void incrementDownloadCount(@Param("id") Long id);

    @Override
    @Modifying
    @Query("""
            update SoftwareApplication a
            set a.downloadCount = a.downloadCount + 1, a.updateDownloadCount = a.updateDownloadCount + 1
            where a.id = :id
            """)
    void incrementUpdateDownloadCount(@Param("id") Long id);
}
