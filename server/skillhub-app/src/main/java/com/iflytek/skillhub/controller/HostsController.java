package com.iflytek.skillhub.controller;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.HostsResponse;
import com.iflytek.skillhub.dto.HostsUpdateRequest;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.HostsAppService;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HostsController extends BaseApiController {
    private static final String ADMIN_PATH = "/api/v1/admin/system-config/hosts";

    private final HostsAppService service;

    public HostsController(HostsAppService service, ApiResponseFactory responseFactory) {
        super(responseFactory);
        this.service = service;
    }

    @Operation(summary = "Discover the hosts profile for xthub-cli")
    @GetMapping("/api/v1/cli/hosts")
    public ApiResponse<HostsResponse> discoverHosts(HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, CacheControl.noStore().getHeaderValue());
        return ok("response.success.read", service.current());
    }

    @Operation(summary = "Read hosts profile settings")
    @GetMapping(ADMIN_PATH)
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<HostsResponse> getHosts() {
        return ok("response.success.read", service.current());
    }

    @Operation(summary = "Update the hosts profile used by xthub-cli")
    @PutMapping(ADMIN_PATH)
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<HostsResponse> updateHosts(
            @Valid @RequestBody HostsUpdateRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        return ok("response.success.updated", service.update(
                request, principal.userId(), AuditRequestContext.from(httpRequest)));
    }
}
