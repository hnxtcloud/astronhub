package com.iflytek.skillhub.dto.catalog;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.iflytek.skillhub.domain.software.SoftwareTargetArch;
import com.iflytek.skillhub.domain.software.SoftwareTargetOs;
import java.time.Instant;
import java.util.List;

public record CapabilityCatalogItem(
        CapabilityType type,
        Long id,
        String coordinate,
        String namespace,
        String slug,
        String displayName,
        String summary,
        String visibility,
        String status,
        String version,
        List<String> targets,
        long primaryMetric,
        Instant updatedAt,
        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<SoftwarePlatformVersion> platformVersions,
        @JsonInclude(JsonInclude.Include.NON_NULL) String iconVersion
) {
    public record SoftwarePlatformVersion(
            SoftwareTargetOs targetOs, SoftwareTargetArch targetArch, String targetDistro, String version
    ) {
    }
}
