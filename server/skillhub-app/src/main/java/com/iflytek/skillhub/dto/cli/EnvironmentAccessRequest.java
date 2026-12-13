package com.iflytek.skillhub.dto.cli;

import java.time.Instant;

public record EnvironmentAccessRequest(
        String coordinate, String operation, String reason, Instant expiresAt
) {}
