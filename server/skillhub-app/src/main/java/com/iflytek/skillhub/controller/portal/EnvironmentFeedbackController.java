package com.iflytek.skillhub.controller.portal;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.domain.feedback.ResourceBudget;
import com.iflytek.skillhub.domain.feedback.service.EnvironmentFeedbackService;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.DeploymentReceipt;
import com.iflytek.skillhub.dto.DeploymentReportRequest;
import com.iflytek.skillhub.dto.ResourceBudgetRequest;
import com.iflytek.skillhub.ratelimit.RateLimit;
import com.iflytek.skillhub.service.EnvironmentFeedbackAppService;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/cli/organizations/{orgId}/feedback")
@PreAuthorize("isAuthenticated()")
public class EnvironmentFeedbackController extends BaseApiController {

    private final EnvironmentFeedbackAppService service;

    public EnvironmentFeedbackController(EnvironmentFeedbackAppService service, ApiResponseFactory responses) {
        super(responses);
        this.service = service;
    }

    @Operation(summary = "Submit an organization member's deployment receipt or use event")
    @PostMapping("/reports")
    @RateLimit(category = "feedback-report", authenticated = 60)
    public ApiResponse<DeploymentReceipt> reportDeployment(@PathVariable String orgId,
            @AuthenticationPrincipal PlatformPrincipal principal, @RequestBody DeploymentReportRequest request) {
        return ok("response.success", service.report(orgId, principal.userId(), request));
    }

    @Operation(summary = "Summarize organization deployment receipts from the last 30 days")
    @GetMapping("/summary")
    @RateLimit(category = "feedback-query", authenticated = 12)
    public ApiResponse<EnvironmentFeedbackService.Summary> environmentSummary(@PathVariable String orgId,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.read", service.summary(orgId, principal.userId()));
    }

    @Operation(summary = "Trace a resource change through each deployed environment")
    @GetMapping("/impact")
    @RateLimit(category = "feedback-query", authenticated = 12)
    public ApiResponse<EnvironmentFeedbackService.Impact> environmentImpact(@PathVariable String orgId,
            @AuthenticationPrincipal PlatformPrincipal principal, @RequestParam String coordinate) {
        return ok("response.success.read", service.impact(orgId, principal.userId(), coordinate));
    }

    @Operation(summary = "Set the organization resource license allowance and estimated cost")
    @PutMapping("/budgets")
    @RateLimit(category = "feedback-budget", authenticated = 30)
    public ApiResponse<ResourceBudget.Terms> setEnvironmentBudget(@PathVariable String orgId,
            @AuthenticationPrincipal PlatformPrincipal principal, @Valid @RequestBody ResourceBudgetRequest request) {
        return ok("response.success", service.budget(orgId, principal.userId(), request));
    }
}
