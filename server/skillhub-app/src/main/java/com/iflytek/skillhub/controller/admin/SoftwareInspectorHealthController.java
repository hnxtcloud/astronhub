package com.iflytek.skillhub.controller.admin;

import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.service.SoftwareInspectorWorkerAdminService;
import com.iflytek.skillhub.dto.software.SoftwareInspectorWorkerRetireRequest;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import jakarta.validation.Valid;
import jakarta.servlet.http.HttpServletRequest;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.software.SoftwareInspectorHealthResponse;
import com.iflytek.skillhub.repository.SoftwareInspectorHealthQueryRepository;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Read-only operational health visible to software administrators. */
@RestController
public class SoftwareInspectorHealthController extends BaseApiController {
    private final SoftwareInspectorHealthQueryRepository health;
    private final SoftwareInspectorWorkerAdminService workers;
    public SoftwareInspectorHealthController(SoftwareInspectorHealthQueryRepository health, ApiResponseFactory factory,
            SoftwareInspectorWorkerAdminService workers) {
        super(factory); this.health = health; this.workers = workers;
    }
    @io.swagger.v3.oas.annotations.Operation(summary = "Read inspector health and physical capacity")
    @GetMapping("/api/v1/admin/software/inspector/health")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareInspectorHealthResponse> read() { return ok("response.success.read", health.read()); }
    @io.swagger.v3.oas.annotations.Operation(summary = "Retire an offline inspector worker")
    @PostMapping("/api/v1/admin/software/inspector/workers/{workerId}/retire")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<Void> retire(
            @PathVariable String workerId,
            @Valid @RequestBody
            SoftwareInspectorWorkerRetireRequest request,
            @AuthenticationPrincipal
            PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        workers.retire(workerId, request.reason(), principal.userId(),
                AuditRequestContext.from(httpRequest));
        return ok("response.success.updated", null);
    }
}
