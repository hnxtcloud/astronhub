package com.iflytek.skillhub.controller.admin;

import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.SoftwarePackageDeletionService;
import com.iflytek.skillhub.service.SoftwarePackageDeletionService.DeletionStatus;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/admin/software/packages/{id}/delete")
public class SoftwarePackageDeletionController extends BaseApiController {
    private final SoftwarePackageDeletionService deletions;
    public SoftwarePackageDeletionController(SoftwarePackageDeletionService deletions, ApiResponseFactory responses) {
        super(responses); this.deletions = deletions;
    }
    public record DeleteRequest(@NotBlank @Size(max = 512) String reason) { }
    @io.swagger.v3.oas.annotations.Operation(summary = "Request asynchronous package revision deletion")
    @PostMapping
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<DeletionStatus> request(@PathVariable Long id, @Valid @RequestBody DeleteRequest body,
            @AuthenticationPrincipal PlatformPrincipal principal, HttpServletRequest request) {
        return ok("response.success.updated", deletions.request(id, principal.userId(), body.reason(),
                AuditRequestContext.from(request)));
    }
    @io.swagger.v3.oas.annotations.Operation(summary = "Read package deletion progress")
    @GetMapping
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<DeletionStatus> status(@PathVariable Long id) {
        return ok("response.success.read", deletions.status(id));
    }
}
