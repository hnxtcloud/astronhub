package com.iflytek.skillhub.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record DependencySourcesUpdateRequest(
        @NotNull @Size(max = 2048) String npmRegistry,
        @Schema(description = "Omit to keep the current Maven repository, or send an empty string to clear it")
        @Size(max = 2048) String mavenRepository,
        @Schema(description = "Simple index for pip and uv. Omit to preserve or send an empty string to clear")
        @Size(max = 2048) String pypiIndex,
        @Schema(description = "Single Go module proxy. Omit to preserve or send an empty string to clear")
        @Size(max = 2048) String goProxy,
        @NotNull Long version
) {}
