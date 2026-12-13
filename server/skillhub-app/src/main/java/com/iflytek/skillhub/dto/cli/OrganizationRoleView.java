package com.iflytek.skillhub.dto.cli;

import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBinding;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingStatus;

public record OrganizationRoleView(String organizationId, String bindingId, String userId,
                                   OrganizationRole role, OrganizationRoleBindingStatus status) {
    public static OrganizationRoleView of(OrganizationRoleBinding binding) {
        return new OrganizationRoleView(binding.getOrganizationId(), binding.getId(), binding.getUserId(),
                binding.getRole(), binding.getStatus());
    }
}
