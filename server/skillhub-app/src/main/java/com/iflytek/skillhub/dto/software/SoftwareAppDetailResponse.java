package com.iflytek.skillhub.dto.software;

import java.time.Instant;
import java.util.List;

/** Full application detail: profile plus releases, packages, recommendations. */
public record SoftwareAppDetailResponse(
        Long id,
        String slug,
        String name,
        String description,
        String iconObjectKey,
        String iconVersion,
        String categoryCode,
        String categoryName,
        String status,
        @io.swagger.v3.oas.annotations.media.Schema(types = {"string", "null"}, nullable = true) String cliCommand,
        Instant createdAt,
        List<SoftwareReleaseResponse> releases
) {
}
