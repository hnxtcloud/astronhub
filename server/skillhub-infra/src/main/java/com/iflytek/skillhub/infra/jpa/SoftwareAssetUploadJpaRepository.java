package com.iflytek.skillhub.infra.jpa;
import com.iflytek.skillhub.domain.software.SoftwareAssetUpload;
import com.iflytek.skillhub.domain.software.SoftwareAssetUploadRepository;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

/** Native FOR UPDATE locks uploads consistently on PostgreSQL and H2 in PostgreSQL mode. */
public interface SoftwareAssetUploadJpaRepository extends JpaRepository<SoftwareAssetUpload, Long>, SoftwareAssetUploadRepository {
    @Override
    @Query(value = "SELECT * FROM software_asset_upload WHERE id = :id FOR UPDATE", nativeQuery = true)
    Optional<SoftwareAssetUpload> findLockedById(Long id);

    @Override
    @Query(value = "SELECT * FROM software_asset_upload WHERE release_id = :releaseId ORDER BY id FOR UPDATE", nativeQuery = true)
    List<SoftwareAssetUpload> findLockedByReleaseIdOrderByIdAsc(Long releaseId);
}
