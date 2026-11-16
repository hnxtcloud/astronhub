package com.iflytek.skillhub.service;
import com.iflytek.skillhub.domain.software.service.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.software.service.SoftwareInspectionTaskService;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.time.Instant;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Retires stale capability reports and retains an immutable administrative audit entry. */
@Service
public class SoftwareInspectorWorkerAdminService {
    private final SoftwareInspectionTaskService tasks;
    private final AuditLogService audit;
    private final RequestIdAccessor requestIds;
    private final ObjectMapper mapper;
    public SoftwareInspectorWorkerAdminService(SoftwareInspectionTaskService tasks, AuditLogService audit,
            RequestIdAccessor requestIds, ObjectMapper mapper) {
        this.tasks = tasks; this.audit = audit; this.requestIds = requestIds; this.mapper = mapper;
    }
    @Transactional
    public void retire(String workerId, String reason, String actor, AuditRequestContext context) {
        var worker = tasks.retireWorker(workerId, Instant.now());
        try {
            audit.record(actor, "software.inspector.worker.retire", "SOFTWARE_INSPECTOR_WORKER", null,
                    requestIds.current(), context.clientIp(), context.userAgent(), mapper.writeValueAsString(
                            Map.of("workerId", workerId, "reason", reason,
                                    "lastSeenAt", worker.getLastSeenAt().toString(),
                                    "reportedPolicyRevision", worker.getReportedPolicyRevision())));
        } catch (com.fasterxml.jackson.core.JsonProcessingException ex) {
            throw new IllegalStateException("Cannot serialize worker retirement audit", ex);
        }
    }
}
