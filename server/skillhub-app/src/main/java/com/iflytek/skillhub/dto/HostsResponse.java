package com.iflytek.skillhub.dto;

import java.time.Instant;

/** Hosts file content published for xthub-cli clients. */
public record HostsResponse(
        String content,
        long version,
        Instant updatedAt
) {}
