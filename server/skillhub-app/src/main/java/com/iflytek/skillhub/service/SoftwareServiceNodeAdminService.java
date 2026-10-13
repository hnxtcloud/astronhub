package com.iflytek.skillhub.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.software.SoftwareServiceNodeRegistry;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SoftwareServiceNodeAdminService {
    private final SoftwareServiceNodeRegistry registry;
    private final AuditLogService audit;
    private final ObjectMapper mapper;
    private final RequestIdAccessor requestIds;
    public SoftwareServiceNodeAdminService(SoftwareServiceNodeRegistry registry, AuditLogService audit,
                                          ObjectMapper mapper, RequestIdAccessor requestIds) {
        this.registry = registry; this.audit = audit; this.mapper = mapper; this.requestIds = requestIds;
    }
    @Transactional
    public void retire(String nodeId, String reason, String actor, AuditRequestContext context) {
        var node = registry.retire(nodeId);
        try {
            audit.record(actor, "software.service.node.retire", "SOFTWARE_SERVICE_NODE", null,
                    requestIds.current(), context.clientIp(), context.userAgent(), mapper.writeValueAsString(
                            Map.of("nodeId", nodeId, "reason", reason, "lastSeenAt", node.getLastSeenAt().toString(),
                                    "reportedPolicyRevision", node.getReportedPolicyRevision(),
                                    "requestBodyLimitBytes", node.getRequestBodyLimitBytes())));
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Cannot serialize service node retirement audit", ex);
        }
    }
}
