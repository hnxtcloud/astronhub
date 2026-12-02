package com.iflytek.skillhub.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record DependencySourcesUpdateRequest(
        @NotNull @Size(max = 2048) String npmRegistry,
        @NotNull Long version
) {}
