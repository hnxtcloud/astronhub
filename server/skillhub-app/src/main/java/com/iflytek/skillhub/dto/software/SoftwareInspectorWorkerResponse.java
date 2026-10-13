package com.iflytek.skillhub.dto.software;

import java.time.Instant;
import com.fasterxml.jackson.databind.JsonNode;

/** Last report plus computed liveness, never inferred solely from task state. */
public record SoftwareInspectorWorkerResponse(String workerId, boolean online, Instant lastSeenAt,
        long reportedPolicyRevision, int maxConcurrentInspections, long memoryLimitBytes,
        long activeTasks, JsonNode toolManifest, long cacheLimitBytes) { }
