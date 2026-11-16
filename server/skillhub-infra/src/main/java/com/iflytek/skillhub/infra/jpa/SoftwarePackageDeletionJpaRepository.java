package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwarePackageDeletion;
import com.iflytek.skillhub.domain.software.SoftwarePackageDeletionRepository;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface SoftwarePackageDeletionJpaRepository extends JpaRepository<SoftwarePackageDeletion, Long>, SoftwarePackageDeletionRepository { }
