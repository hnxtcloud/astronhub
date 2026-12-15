package com.iflytek.skillhub.dto.software;

import jakarta.validation.constraints.NotNull;

/** The portal visibility and download setting of a single software application. */
public record SoftwareGuestAccessRequest(@NotNull Boolean enabled) {
}
