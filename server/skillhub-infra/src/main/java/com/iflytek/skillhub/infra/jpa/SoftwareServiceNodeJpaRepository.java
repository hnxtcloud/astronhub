package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwareServiceNode;
import com.iflytek.skillhub.domain.software.SoftwareServiceNodeRepository;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SoftwareServiceNodeJpaRepository
        extends JpaRepository<SoftwareServiceNode, String>, SoftwareServiceNodeRepository { }
