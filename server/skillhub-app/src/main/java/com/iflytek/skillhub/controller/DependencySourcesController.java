package com.iflytek.skillhub.controller;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.DependencySourcesResponse;
import com.iflytek.skillhub.dto.DependencySourcesSettingsResponse;
import com.iflytek.skillhub.dto.DependencySourcesUpdateRequest;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.DependencySourcesAppService;
import com.iflytek.skillhub.service.DependencySourceProxyService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Hidden;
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
    private final DependencySourceProxyService proxy;

    public DependencySourcesController(DependencySourcesAppService service,
                                       DependencySourceProxyService proxy,
                                       ApiResponseFactory responseFactory) {
        super(responseFactory);
        this.service = service;
        this.proxy = proxy;
    }

    @Operation(summary = "Discover the default dependency sources for AstronHub CLI")
    @GetMapping("/api/v1/cli/dependency-sources")
    public ApiResponse<DependencySourcesResponse> discoverDependencySources(HttpServletRequest request,
                                                                              HttpServletResponse response) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, CacheControl.noStore().getHeaderValue());
        DependencySourcesSettingsResponse sources = service.current();
        return ok("response.success.read", new DependencySourcesResponse(
                proxyUrl(request, "npm", sources.npmRegistry()),
                proxyUrl(request, "maven", sources.mavenRepository()),
                proxyUrl(request, "pypi", sources.pypiIndex()),
                proxyUrl(request, "go", sources.goProxy())));
    }

    @Operation(summary = "Relay a configured dependency source through xthub")
    @Hidden
    @GetMapping("/api/v1/cli/dependency-proxy/{source}/**")
    public void proxyDependencySource(@org.springframework.web.bind.annotation.PathVariable String source,
                                      HttpServletRequest request,
                                      HttpServletResponse response) throws java.io.IOException {
        proxy.relay(source, request, response, proxyEndpoint(request, source));
    }

    @Hidden
    @org.springframework.web.bind.annotation.RequestMapping(value = "/api/v1/cli/dependency-proxy/{source}/**",
            method = org.springframework.web.bind.annotation.RequestMethod.HEAD)
    public void headDependencySource(@org.springframework.web.bind.annotation.PathVariable String source,
                                     HttpServletRequest request,
                                     HttpServletResponse response) throws java.io.IOException {
        proxy.relay(source, request, response, proxyEndpoint(request, source));
    }

    private static String proxyUrl(HttpServletRequest request, String source, String configured) {
        if (configured.isBlank()) return "";
        return proxyEndpoint(request, source);
    }

    private static String proxyEndpoint(HttpServletRequest request, String source) {
        String base = request.getScheme() + "://" + request.getServerName();
        int port = request.getServerPort();
        if (!(request.isSecure() && port == 443) && !(!request.isSecure() && port == 80)) base += ":" + port;
        return base + request.getContextPath() + "/api/v1/cli/dependency-proxy/" + source + "/";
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
