package com.iflytek.skillhub.controller;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.DependencySourcesResponse;
import com.iflytek.skillhub.dto.DependencySourcesSettingsResponse;
import com.iflytek.skillhub.dto.DependencySourcesUpdateRequest;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.DependencySourcesAppService;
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
public class DependencySourcesController extends BaseApiController {
    private static final String ADMIN_PATH = "/api/v1/admin/system-config/dependency-sources";

    private final DependencySourcesAppService service;

    public DependencySourcesController(DependencySourcesAppService service, ApiResponseFactory responseFactory) {
        super(responseFactory);
        this.service = service;
    }

    @Operation(summary = "Discover the default dependency sources for AstronHub CLI")
    @GetMapping("/api/v1/cli/dependency-sources")
    public ApiResponse<DependencySourcesResponse> discoverDependencySources(HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, CacheControl.noStore().getHeaderValue());
        DependencySourcesSettingsResponse sources = service.current();
        return ok("response.success.read", new DependencySourcesResponse(
                sources.npmRegistry(), sources.mavenRepository(), sources.pypiIndex(), sources.goProxy()));
    }

    @Operation(summary = "Read dependency source settings")
    @GetMapping(ADMIN_PATH)
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<DependencySourcesSettingsResponse> getDependencySourcesSettings() {
        return ok("response.success.read", service.current());
    }

    @Operation(summary = "Update the default dependency sources")
    @PutMapping(ADMIN_PATH)
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<DependencySourcesSettingsResponse> updateDependencySourcesSettings(
            @Valid @RequestBody DependencySourcesUpdateRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        return ok("response.success.updated", service.update(
                request, principal.userId(), AuditRequestContext.from(httpRequest)));
    }
}
