package com.iflytek.skillhub.dto.software;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Operator explanation retained with retirement audit evidence. */
public record SoftwareInspectorWorkerRetireRequest(@NotBlank @Size(max = 1000) String reason) { }
