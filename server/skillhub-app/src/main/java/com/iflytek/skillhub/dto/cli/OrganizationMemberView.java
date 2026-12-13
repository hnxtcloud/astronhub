package com.iflytek.skillhub.dto.cli;

import com.iflytek.skillhub.domain.organization.OrganizationMembership;
import com.iflytek.skillhub.domain.organization.OrganizationMembershipStatus;

public record OrganizationMemberView(String organizationId, String membershipId, String userId,
                                     OrganizationMembershipStatus status, long authorityVersion) {
    public static OrganizationMemberView of(OrganizationMembership member) {
        return new OrganizationMemberView(member.getOrganizationId(), member.getId(), member.getUserId(),
                member.getStatus(), member.getAuthorityVersion());
    }
}
