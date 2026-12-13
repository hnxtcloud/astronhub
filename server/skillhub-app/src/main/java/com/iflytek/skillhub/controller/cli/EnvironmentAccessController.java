package com.iflytek.skillhub.controller.cli;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.PageResponse;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessCheck;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessDecision;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessDelegation;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessRequest;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessView;
import com.iflytek.skillhub.service.EnvironmentAccessAppService;
import io.swagger.v3.oas.annotations.Operation;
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
@RequestMapping("/api/v1/cli/organizations/{orgId}/access")
@PreAuthorize("isAuthenticated()")
public class EnvironmentAccessController extends BaseApiController {

    private final EnvironmentAccessAppService service;

    public EnvironmentAccessController(EnvironmentAccessAppService service, ApiResponseFactory responseFactory) {
        super(responseFactory);
        this.service = service;
    }

    @Operation(summary = "Check the caller's organization approval for an exact resource and operation")
    @GetMapping("/check")
    public ApiResponse<EnvironmentAccessCheck> checkEnvironmentAccess(
            @PathVariable String orgId, @RequestParam String coordinate, @RequestParam String operation,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.read", new EnvironmentAccessCheck(
                service.canUse(orgId, principal.userId(), coordinate, operation)));
    }

    @Operation(summary = "List personal requests and delegations, or the organization owner's review queue")
    @GetMapping("/requests")
    public ApiResponse<PageResponse<EnvironmentAccessView>> listEnvironmentAccess(
            @PathVariable String orgId, @RequestParam(defaultValue = "mine") String scope,
            @RequestParam(defaultValue = "0") int page, @RequestParam(defaultValue = "20") int size,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.read", service.list(orgId, principal.userId(), scope, page, size));
    }

    @Operation(summary = "Inspect an organization access request or delegation")
    @GetMapping("/requests/{id}")
    public ApiResponse<EnvironmentAccessView> getEnvironmentAccess(
            @PathVariable String orgId, @PathVariable String id,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.read", service.status(orgId, principal.userId(), id));
    }

    @Operation(summary = "Request a time-limited organization approval")
    @PostMapping("/requests")
    public ApiResponse<EnvironmentAccessView> requestEnvironmentAccess(
            @PathVariable String orgId, @RequestBody EnvironmentAccessRequest input,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.created", service.request(orgId, principal.userId(), input));
    }

    @Operation(summary = "Approve another member’s pending request")
    @PostMapping("/requests/{id}/approve")
    public ApiResponse<EnvironmentAccessView> approveEnvironmentAccess(
            @PathVariable String orgId, @PathVariable String id,
            @RequestBody EnvironmentAccessDecision input,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.updated", service.decide(orgId, principal.userId(), id, true, input.reason()));
    }

    @Operation(summary = "Reject another member’s pending request")
    @PostMapping("/requests/{id}/reject")
    public ApiResponse<EnvironmentAccessView> rejectEnvironmentAccess(
            @PathVariable String orgId, @PathVariable String id,
            @RequestBody EnvironmentAccessDecision input,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.updated", service.decide(orgId, principal.userId(), id, false, input.reason()));
    }

    @Operation(summary = "Revoke an approval and its delegations or withdraw a pending request")
    @PostMapping("/requests/{id}/revoke")
    public ApiResponse<EnvironmentAccessView> revokeEnvironmentAccess(
            @PathVariable String orgId, @PathVariable String id,
            @RequestBody EnvironmentAccessDecision input,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.revoked", service.revoke(orgId, principal.userId(), id, input.reason()));
    }

    @Operation(summary = "Delegate a personal approval to another member until the specified instant")
    @PostMapping("/requests/{id}/delegate")
    public ApiResponse<EnvironmentAccessView> delegateEnvironmentAccess(
            @PathVariable String orgId, @PathVariable String id,
            @RequestBody EnvironmentAccessDelegation input,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.created", service.delegate(orgId, principal.userId(), id, input));
    }
}
