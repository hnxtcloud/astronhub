package com.iflytek.skillhub.dto;

import com.iflytek.skillhub.domain.environment.EnvironmentLayer;
import com.iflytek.skillhub.domain.environment.EnvironmentRule;
import java.util.List;

public record EnvironmentProfile(EnvironmentLayer layer, String key, Long revision, List<EnvironmentRule> resources) {
}
