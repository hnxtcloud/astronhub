package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwarePackageReadLease;
import com.iflytek.skillhub.domain.software.SoftwarePackageReadLeaseRepository;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface SoftwarePackageReadLeaseJpaRepository extends JpaRepository<SoftwarePackageReadLease, String>, SoftwarePackageReadLeaseRepository { }
