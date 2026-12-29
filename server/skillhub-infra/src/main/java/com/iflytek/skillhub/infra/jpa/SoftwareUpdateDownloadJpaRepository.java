package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwareUpdateDownload;
import com.iflytek.skillhub.domain.software.SoftwareUpdateDownloadRepository;
import java.time.Instant;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Native conflict handling lets concurrent ranges across nodes elect one counter writer. */
public interface SoftwareUpdateDownloadJpaRepository
        extends JpaRepository<SoftwareUpdateDownload, String>, SoftwareUpdateDownloadRepository {
    @Override
    @Modifying
    @Query(value = """
            INSERT INTO software_update_download (fingerprint, expires_at)
            VALUES (:fingerprint, :expiresAt) ON CONFLICT DO NOTHING
            """, nativeQuery = true)
    int insertIfAbsent(@Param("fingerprint") String fingerprint, @Param("expiresAt") Instant expiresAt);

    @Override
    @Modifying
    @Query("delete from SoftwareUpdateDownload d where d.fingerprint = :fingerprint and d.expiresAt <= :now")
    void deleteIfExpired(@Param("fingerprint") String fingerprint, @Param("now") Instant now);

    @Override
    @Modifying
    @Query("delete from SoftwareUpdateDownload d where d.expiresAt <= :now")
    void deleteExpired(@Param("now") Instant now);
}
