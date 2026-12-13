package com.iflytek.skillhub.dto;

import java.util.List;

public record EnvironmentAssignment(String userId, Long revision, String department, String position, List<String> projects) {
}
