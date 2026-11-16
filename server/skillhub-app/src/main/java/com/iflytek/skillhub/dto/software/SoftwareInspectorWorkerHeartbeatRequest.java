package com.iflytek.skillhub.dto.software;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** Deployment capability report sent on startup and every thirty seconds. */
public record SoftwareInspectorWorkerHeartbeatRequest(
        @NotBlank @Size(max = 200) String workerId,
        @Min(1) @Max(16) int maxConcurrentInspections,
        @Min(67108864) long memoryLimitBytes,
        @Min(0) long reportedPolicyRevision,
        @NotNull JsonNode toolManifest,
        @Min(1) long cacheLimitBytes) { }
