package com.iflytek.skillhub.dto;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** A complete hosts file replacement guarded by the current setting version. */
public record HostsUpdateRequest(
        @NotNull @Size(max = 65_536) String content,
        @NotNull Long version
) {}
