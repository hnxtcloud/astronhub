package com.iflytek.skillhub.dto.cli;

import java.time.Instant;

public record EnvironmentAccessDelegation(
        String userId, String reason, Instant expiresAt
) {}
