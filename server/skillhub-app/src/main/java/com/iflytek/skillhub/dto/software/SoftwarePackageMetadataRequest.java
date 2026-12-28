package com.iflytek.skillhub.dto.software;

import jakarta.validation.constraints.NotBlank;

/** Human-confirmed identity, kept separately from immutable parser evidence. */
public record SoftwarePackageMetadataRequest(@NotBlank String displayVersion,
        @NotBlank String originalFullVersion, @NotBlank String targetOs,
        @NotBlank String targetArch, String targetDistro, @NotBlank String applicabilityNote,
        String installer, String productKey) {
}
