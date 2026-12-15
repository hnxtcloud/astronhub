package com.iflytek.skillhub.dto.software;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;

/** An explicit null removes the CLI designation. */
public record SoftwareCliCommandRequest(
        @JsonProperty(required = true)
        @Schema(types = {"string", "null"}, nullable = true, requiredMode = Schema.RequiredMode.REQUIRED,
                description = "Executable basename without extension, or null to disable CLI installation")
        String cliCommand
) {
}
