package com.iflytek.skillhub.controller;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.domain.environment.EnvironmentLayer;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.EnvironmentAssignment;
import com.iflytek.skillhub.dto.EnvironmentProfile;
import com.iflytek.skillhub.dto.EnvironmentResolution;
import com.iflytek.skillhub.service.EnvironmentProfileAppService;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/cli/organizations/{orgId}/environment")
@PreAuthorize("isAuthenticated()")
public class EnvironmentProfileController extends BaseApiController {
    private final EnvironmentProfileAppService service;

    public EnvironmentProfileController(ApiResponseFactory responses, EnvironmentProfileAppService service) {
        super(responses);
        this.service = service;
    }

    @GetMapping("/resolve")
    public ApiResponse<EnvironmentResolution> resolveEnvironment(
            @PathVariable String orgId, @AuthenticationPrincipal PlatformPrincipal principal,
            @RequestParam(required = false) String project) {
        return ok("response.success.read", service.resolve(orgId, principal.userId(), project));
    }

    @GetMapping("/profile")
    public ApiResponse<EnvironmentProfile> getEnvironmentProfile(
            @PathVariable String orgId, @AuthenticationPrincipal PlatformPrincipal principal,
            @RequestParam EnvironmentLayer layer, @RequestParam(required = false) String key) {
        return ok("response.success.read", service.profile(orgId, principal.userId(), layer, key));
    }

    @PutMapping("/profile")
    public ApiResponse<EnvironmentProfile> replaceEnvironmentProfile(
            @PathVariable String orgId, @AuthenticationPrincipal PlatformPrincipal principal,
            @RequestBody EnvironmentProfile input) {
        return ok("response.success.updated", service.replace(orgId, principal.userId(), input));
    }

    @PutMapping("/personal")
    public ApiResponse<EnvironmentProfile> replacePersonalEnvironment(
            @PathVariable String orgId, @AuthenticationPrincipal PlatformPrincipal principal,
            @RequestBody EnvironmentProfile input) {
        if (input.layer() != EnvironmentLayer.PERSONAL) {
            throw new DomainForbiddenException("error.organization.permission.denied");
        }
        return ok("response.success.updated", service.replace(orgId, principal.userId(), input));
    }

    @GetMapping("/assignment")
    public ApiResponse<EnvironmentAssignment> getEnvironmentAssignment(
            @PathVariable String orgId, @AuthenticationPrincipal PlatformPrincipal principal,
            @RequestParam String userId) {
        return ok("response.success.read", service.assignment(orgId, principal.userId(), userId));
    }

    @PutMapping("/assignment")
    public ApiResponse<EnvironmentAssignment> assignEnvironment(
            @PathVariable String orgId, @AuthenticationPrincipal PlatformPrincipal principal,
            @RequestBody EnvironmentAssignment input) {
        return ok("response.success.updated", service.assign(orgId, principal.userId(), input));
    }
}
