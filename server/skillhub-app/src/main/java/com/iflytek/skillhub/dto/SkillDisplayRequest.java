package com.iflytek.skillhub.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record SkillDisplayRequest(
        @NotBlank(message = "{validation.required}") @Size(max = 200) String displayName,
        @NotNull @Size(max = 20000) String summary
) {}
