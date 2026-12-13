package com.iflytek.skillhub.dto;

import io.swagger.v3.oas.annotations.media.Schema;

public record DependencySourcesResponse(
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String npmRegistry,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String mavenRepository,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String pypiIndex,
        @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String goProxy
) {}
