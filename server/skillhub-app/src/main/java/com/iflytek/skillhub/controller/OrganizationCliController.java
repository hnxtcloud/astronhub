package com.iflytek.skillhub.controller;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.OrganizationCreateRequest;
import com.iflytek.skillhub.dto.OrganizationCreateResponse;
import com.iflytek.skillhub.dto.cli.OrganizationMemberView;
import com.iflytek.skillhub.dto.cli.OrganizationRoleView;
import com.iflytek.skillhub.service.OrganizationCliAppService;
import com.iflytek.skillhub.service.OrganizationCliAppService.MemberAction;
import com.iflytek.skillhub.service.PlatformOrganizationCreateAppService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/cli/organizations")
@PreAuthorize("isAuthenticated()")
public class OrganizationCliController extends BaseApiController {
    private final PlatformOrganizationCreateAppService create;
    private final OrganizationCliAppService organization;

    public OrganizationCliController(ApiResponseFactory responses, PlatformOrganizationCreateAppService create,
                                     OrganizationCliAppService organization) {
        super(responses);
        this.create = create;
        this.organization = organization;
    }

    public record OrganizationMemberChange(@NotNull MemberAction action, @NotBlank @Size(max = 128) String target) {}
    public record OrganizationRoleChange(@Size(max = 128) String userId, OrganizationRole role,
                                         @Size(min = 1, max = 64) String bindingId) {}

    @PostMapping
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<OrganizationCreateResponse> createCliOrganization(
            @Valid @RequestBody OrganizationCreateRequest input, @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.created", create.create(input, principal.userId()));
    }

    @GetMapping("/{orgId}/members")
    public ApiResponse<OrganizationMemberView> inspectCliMember(@PathVariable String orgId, @RequestParam String userId,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.read", organization.member(orgId, principal.userId(), userId));
    }

    @GetMapping("/{orgId}/roles")
    public ApiResponse<List<OrganizationRoleView>> inspectCliRoles(@PathVariable String orgId, @RequestParam String userId,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.read", organization.roles(orgId, principal.userId(), userId));
    }

    @PostMapping("/{orgId}/members")
    public ApiResponse<OrganizationMemberView> changeCliMember(@PathVariable String orgId,
            @Valid @RequestBody OrganizationMemberChange input, @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.updated", organization.changeMember(orgId, principal.userId(),
                input.action(), input.target()));
    }

    @PostMapping("/{orgId}/roles")
    public ApiResponse<OrganizationRoleView> changeCliRole(@PathVariable String orgId,
            @Valid @RequestBody OrganizationRoleChange input, @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.updated", organization.changeRole(orgId, principal.userId(),
                input.userId(), input.role(), input.bindingId()));
    }
}
