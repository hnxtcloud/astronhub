package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.software.SoftwareInspectorWorker;
import com.iflytek.skillhub.domain.software.SoftwareInspectorWorkerRepository;
import org.springframework.data.jpa.repository.JpaRepository;

/** Persistence adapter for the inspector presence registry. */
public interface SoftwareInspectorWorkerJpaRepository
        extends JpaRepository<SoftwareInspectorWorker, String>, SoftwareInspectorWorkerRepository { }
