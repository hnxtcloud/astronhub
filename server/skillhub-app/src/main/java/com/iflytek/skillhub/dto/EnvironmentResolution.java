package com.iflytek.skillhub.dto;

import com.iflytek.skillhub.domain.environment.EnvironmentPolicyService.Origin;
import com.iflytek.skillhub.domain.environment.EnvironmentRule;
import com.iflytek.skillhub.domain.organization.OrganizationAccessSnapshot;
import java.util.List;

public record EnvironmentResolution(
        OrganizationAccessSnapshot identity, String department, String position, List<String> projects,
        String project, List<Origin> layers, List<EnvironmentSelection> resources, List<String> deniedCoordinates
) {
    public record EnvironmentSelection(
            EnvironmentRule rule, Origin origin, String source, boolean approvalRequired, boolean allowed
    ) {}
}
