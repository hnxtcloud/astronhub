package com.iflytek.skillhub.dto.software;

/** Point-in-time accounting preview; existing operations retain their admitted snapshots. */
public record SoftwareSettingsImpactResponse(boolean usageKnown, long usedBytes, long reservedBytes,
        long availableBytes, long quotaExceededBytes) { }
