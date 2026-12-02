package com.iflytek.skillhub.dto.cli;

import com.fasterxml.jackson.annotation.JsonInclude;

import java.util.List;

public record CliWhoAmIResponse(
        String handle,
        String displayName,
        String email,
        @JsonInclude(JsonInclude.Include.NON_NULL) List<String> capabilities,
        @JsonInclude(JsonInclude.Include.NON_NULL) Boolean legacyCompat
) {}
