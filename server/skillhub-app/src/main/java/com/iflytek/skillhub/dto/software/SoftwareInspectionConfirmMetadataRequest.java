package com.iflytek.skillhub.dto.software;

import java.util.Map;
import jakarta.validation.constraints.NotNull;

/**
 * Administrator metadata fill-in for a package whose inspection could not
 * extract version fields. Rejected when the revision already carries
 * extracted fields, and rejected entirely while basic validation failed.
 */
public record SoftwareInspectionConfirmMetadataRequest(
        @NotNull Map<String, String> rawVersionFields
) {
}
