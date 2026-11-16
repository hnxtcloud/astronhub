package com.iflytek.skillhub.dto.software;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;

/** Validation previews do not create a revision or require a change reason. */
public record SoftwareSettingsValidationRequest(@NotNull @Valid SoftwarePolicyConfigDto config) {
}
