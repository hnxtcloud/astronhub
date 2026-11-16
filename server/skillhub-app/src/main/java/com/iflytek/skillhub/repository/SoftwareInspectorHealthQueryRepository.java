package com.iflytek.skillhub.repository;
import com.iflytek.skillhub.domain.software.service.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.software.SoftwareInspectionTaskRepository;
import com.iflytek.skillhub.domain.software.SoftwareInspectorWorkerRepository;
import com.iflytek.skillhub.domain.software.service.SoftwarePolicyService;
import com.iflytek.skillhub.dto.software.SoftwareInspectorHealthResponse;
import com.iflytek.skillhub.dto.software.SoftwareInspectorWorkerResponse;
import java.time.Instant;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Joins authoritative policy, queue counters, and worker capability reports. */
@Repository
public class SoftwareInspectorHealthQueryRepository {
    private final SoftwareInspectorWorkerRepository workers;
    private final SoftwareInspectionTaskRepository tasks;
    private final SoftwarePolicyService policy;
    private final ObjectMapper mapper;
    public SoftwareInspectorHealthQueryRepository(SoftwareInspectorWorkerRepository workers,
            SoftwareInspectionTaskRepository tasks, SoftwarePolicyService policy, ObjectMapper mapper) {
        this.workers = workers; this.tasks = tasks; this.policy = policy; this.mapper = mapper;
    }
    @Transactional(readOnly = true)
    public SoftwareInspectorHealthResponse read() {
        Instant now = Instant.now();
        var reports = workers.findAll().stream().map(worker -> {
            com.fasterxml.jackson.databind.JsonNode manifest;
            try { manifest = mapper.readTree(worker.getToolManifest()); }
            catch (com.fasterxml.jackson.core.JsonProcessingException ex) { manifest = mapper.createObjectNode(); }
            return new SoftwareInspectorWorkerResponse(worker.getWorkerId(), worker.isOnline(now),
                    worker.getLastSeenAt(), worker.getReportedPolicyRevision(), worker.getMaxConcurrentInspections(),
                    worker.getMemoryLimitBytes(), tasks.countActiveLeases(worker.getWorkerId(), now), manifest, worker.getCacheLimitBytes());
        }).toList();
        return new SoftwareInspectorHealthResponse(policy.requireActive().revision(), tasks.countPending(), reports);
    }
}
