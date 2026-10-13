package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwareApplication;
import com.iflytek.skillhub.domain.software.SoftwareApplicationRepository;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface SoftwareApplicationJpaRepository
        extends JpaRepository<SoftwareApplication, Long>, SoftwareApplicationRepository {
    @org.springframework.data.jpa.repository.Query(value = "SELECT * FROM software_application WHERE id = :id FOR UPDATE", nativeQuery = true)
    java.util.Optional<SoftwareApplication> findLockedById(@org.springframework.data.repository.query.Param("id") Long id);

}
