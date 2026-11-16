package com.iflytek.skillhub.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** Records only transfer summaries, in the transaction that commits the logical operation. */
@Service
public class SoftwareTransferAuditService {
    private final AuditLogService audit;
    private final RequestIdAccessor requestIds;
    private final ObjectMapper mapper;

    public SoftwareTransferAuditService(AuditLogService audit, RequestIdAccessor requestIds, ObjectMapper mapper) {
        this.audit = audit;
        this.requestIds = requestIds;
        this.mapper = mapper;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void record(String actor, String action, String targetType, Long targetId, Map<String, Object> detail) {
        var attributes = RequestContextHolder.getRequestAttributes();
        AuditRequestContext context = attributes instanceof ServletRequestAttributes servlet
                ? AuditRequestContext.from(servlet.getRequest()) : null;
        try {
            audit.record(actor, action, targetType, targetId, requestIds.current(),
                    context == null ? null : bounded(context.clientIp(), 64),
                    context == null ? null : bounded(context.userAgent(), 512), mapper.writeValueAsString(detail));
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Cannot serialize software transfer audit", exception);
        }
    }

    private String bounded(String value, int length) {
        return value == null ? null : value.substring(0, Math.min(value.length(), length));
    }
}
