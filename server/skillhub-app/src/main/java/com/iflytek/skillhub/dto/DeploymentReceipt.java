package com.iflytek.skillhub.dto;

import java.time.Instant;

public record DeploymentReceipt(String reportId, Instant recordedAt, boolean replayed) {
}
