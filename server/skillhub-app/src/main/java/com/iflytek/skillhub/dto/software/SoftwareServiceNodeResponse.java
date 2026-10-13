package com.iflytek.skillhub.dto.software;

import java.time.Instant;

/** Values are reports, not a claim that the proxy was probed or hot reconfigured. */
public record SoftwareServiceNodeResponse(String nodeId, long requestBodyLimitBytes,
        long reportedPolicyRevision, Instant lastSeenAt, boolean online, boolean capabilityKnown) { }
