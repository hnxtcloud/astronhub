package com.iflytek.skillhub.controller.internal;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.software.service.SoftwareInspectionTaskService;
import com.iflytek.skillhub.dto.software.SoftwareInspectorWorkerHeartbeatRequest;
import jakarta.validation.Valid;
import java.time.Instant;
import java.util.Map;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/** Uses the same restricted inspector-token filter as the task protocol. */
@RestController
public class SoftwareInspectorPresenceController {
    private final SoftwareInspectionTaskService tasks;
    public SoftwareInspectorPresenceController(SoftwareInspectionTaskService tasks) { this.tasks = tasks; }

    @io.swagger.v3.oas.annotations.Operation(summary = "Register inspector presence and physical capacity")
    @PostMapping("/api/v1/internal/software/inspector/workers/heartbeat")
    public Map<String, Long> heartbeat(@Valid @RequestBody SoftwareInspectorWorkerHeartbeatRequest request) {
        return Map.of("activePolicyRevision", tasks.reportWorker(request.workerId(),
                request.maxConcurrentInspections(), request.memoryLimitBytes(), request.reportedPolicyRevision(),
                request.toolManifest().toString(), Instant.now(), request.cacheLimitBytes()));
    }
}
