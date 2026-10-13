package com.iflytek.skillhub.dto.software;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record SoftwareServiceNodeRetireRequest(@NotBlank @Size(max = 1000) String reason) { }
