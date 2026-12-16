package com.iflytek.skillhub.dto.software;

import java.time.Instant;

/** Admin summary row of a software application with its lifecycle status. */
public record SoftwareAppAdminSummaryResponse(
        Long id,
        String slug,
        String name,
        String description,
        String iconObjectKey,
        String iconVersion,
        String categoryCode,
        String categoryName,
        String status,
        boolean guestAccessEnabled,
        @io.swagger.v3.oas.annotations.media.Schema(types = {"string", "null"}, nullable = true) String cliCommand,
        Instant createdAt,
        Instant updatedAt
) {
}
