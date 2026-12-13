package com.iflytek.skillhub.dto;

import jakarta.validation.constraints.NotNull;

public record ResourceBudgetRequest(String coordinate, String license, @NotNull Integer seats,
                                    String costCenter, String currency, @NotNull Long unitCostMinor,
                                    @NotNull Long revision) {
}
