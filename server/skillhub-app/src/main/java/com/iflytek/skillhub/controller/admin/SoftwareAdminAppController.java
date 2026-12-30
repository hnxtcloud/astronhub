package com.iflytek.skillhub.controller.admin;

import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.domain.software.SoftwareApplication;
import com.iflytek.skillhub.domain.software.SoftwareApplicationStatus;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.MessageResponse;
import com.iflytek.skillhub.dto.software.SoftwareAppAdminSummaryResponse;
import com.iflytek.skillhub.dto.software.SoftwareAppCreateRequest;
import com.iflytek.skillhub.dto.software.SoftwareAppDetailResponse;
import com.iflytek.skillhub.dto.software.SoftwareAppSummaryResponse;
import com.iflytek.skillhub.dto.software.SoftwareAppUpdateRequest;
import com.iflytek.skillhub.dto.software.SoftwareGuestAccessRequest;
import com.iflytek.skillhub.dto.software.SoftwareCliCommandRequest;
import com.iflytek.skillhub.dto.PageResponse;
import com.iflytek.skillhub.dto.software.SoftwareCategoryCreateRequest;
import com.iflytek.skillhub.dto.software.SoftwareCategoryResponse;
import com.iflytek.skillhub.dto.software.SoftwareCategoryUpdateRequest;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.repository.SoftwareCatalogQueryRepository;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.SoftwareAdminAppService;
import com.iflytek.skillhub.service.SoftwareApplicationDeletionService;
import com.iflytek.skillhub.service.SoftwareCatalogAppService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Locale;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Admin API for software applications and the category dictionary. The
 * SOFTWARE_ADMIN duty is additive; SUPER_ADMIN always passes.
 */
@RestController
@RequestMapping("/api/v1/admin/software")
public class SoftwareAdminAppController extends BaseApiController {

    private final SoftwareAdminAppService adminAppService;
    private final SoftwareApplicationDeletionService deletions;
    private final SoftwareCatalogAppService catalogAppService;
    private final SoftwareCatalogQueryRepository catalogQueryRepository;

    public SoftwareAdminAppController(SoftwareAdminAppService adminAppService,
                                      SoftwareApplicationDeletionService deletions,
                                      SoftwareCatalogAppService catalogAppService,
                                      SoftwareCatalogQueryRepository catalogQueryRepository,
                                      ApiResponseFactory responseFactory) {
        super(responseFactory);
        this.adminAppService = adminAppService;
        this.deletions = deletions;
        this.catalogAppService = catalogAppService;
        this.catalogQueryRepository = catalogQueryRepository;
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "List apps (admin app)")
    @GetMapping("/apps")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<PageResponse<SoftwareAppAdminSummaryResponse>> listApps(
            @RequestParam(required = false) Long appId,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String status,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        SoftwareApplicationStatus statusFilter = null;
        if (status != null && !status.isBlank()) {
            try {
                statusFilter = SoftwareApplicationStatus.valueOf(status.trim().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException ex) {
                throw new DomainBadRequestException("error.software.app.statusInvalid", status);
            }
        }
        Page<SoftwareAppAdminSummaryResponse> result = catalogQueryRepository.searchAppsForAdmin(
                appId, keyword, category, statusFilter,
                PageRequest.of(Math.max(page, 0), Math.min(Math.max(size, 1), 100),
                        Sort.by(Sort.Direction.DESC, "updatedAt")));
        return ok("response.success.read", new PageResponse<>(
                result.getContent(), result.getTotalElements(), result.getNumber(), result.getSize()));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Create app (admin app)")
    @PostMapping("/apps")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareAppSummaryResponse> createApp(
            @Valid @RequestBody SoftwareAppCreateRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        SoftwareApplication app = adminAppService.createApp(request, principal.userId(),
                AuditRequestContext.from(httpRequest));
        return ok("response.success.created", toSummary(app));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Update app (admin app)")
    @PutMapping("/apps/{id}")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareAppSummaryResponse> updateApp(
            @PathVariable Long id,
            @Valid @RequestBody SoftwareAppUpdateRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        SoftwareApplication app = adminAppService.updateApp(id, request, principal.userId(),
                AuditRequestContext.from(httpRequest));
        return ok("response.success.updated", toSummary(app));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Set guest browsing and downloads for a software application")
    @PutMapping("/apps/{id}/guest-access")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareGuestAccessRequest> setGuestAccess(
            @PathVariable Long id,
            @Valid @RequestBody SoftwareGuestAccessRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        adminAppService.setGuestAccess(id, request.enabled(), principal.userId(), AuditRequestContext.from(httpRequest));
        return ok("response.success.updated", request);
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Set or clear the portable CLI command for a software application")
    @PutMapping("/apps/{id}/cli-command")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareAppAdminSummaryResponse> setCliCommand(
            @PathVariable Long id,
            @Valid @RequestBody SoftwareCliCommandRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        return ok("response.success.updated", adminAppService.setCliCommand(
                id, request.cliCommand(), principal.userId(), AuditRequestContext.from(httpRequest)));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Delete software and schedule removal of its packages and update assets")
    @DeleteMapping("/apps/{id}")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<Void> deleteSoftwareApp(
            @PathVariable Long id,
            @RequestParam String confirmSlug,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        deletions.deleteApp(id, confirmSlug, principal.userId(), AuditRequestContext.from(httpRequest));
        return ok("response.success.deleted", null);
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Publish app (admin app)")
    @PostMapping("/apps/{id}/publish")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareAppSummaryResponse> publishApp(
            @PathVariable Long id,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        SoftwareApplication app = adminAppService.publishApp(id, principal.userId(),
                AuditRequestContext.from(httpRequest));
        return ok("response.success.published", toSummary(app));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Take down a software application", description = "Blocks new sessions and streams; streams admitted before takedown may finish.")
    @PostMapping("/apps/{id}/takedown")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareAppSummaryResponse> takeDownApp(
            @PathVariable Long id,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        SoftwareApplication app = adminAppService.takeDownApp(id, principal.userId(),
                AuditRequestContext.from(httpRequest));
        return ok("response.success.updated", toSummary(app));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Restore app (admin app)")
    @PostMapping("/apps/{id}/restore")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareAppSummaryResponse> restoreApp(
            @PathVariable Long id,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        SoftwareApplication app = adminAppService.restoreApp(id, principal.userId(),
                AuditRequestContext.from(httpRequest));
        return ok("response.success.updated", toSummary(app));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Get app detail (admin app)")
    @GetMapping("/apps/{slug}/detail")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareAppDetailResponse> getAppDetail(@PathVariable String slug) {
        SoftwareAppDetailResponse detail = catalogAppService.getAppDetail(slug);
        if (detail == null) {
            throw new com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException(
                    "error.software.app.notFound", slug);
        }
        return ok("response.success.read", detail);
    }

    // ---- Categories ---------------------------------------------------

    @io.swagger.v3.oas.annotations.Operation(summary = "List categories (admin app)")
    @GetMapping("/categories")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<List<SoftwareCategoryResponse>> listCategories() {
        return ok("response.success.read", adminAppService.listCategories());
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Create category (admin app)")
    @PostMapping("/categories")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareCategoryResponse> createCategory(
            @Valid @RequestBody SoftwareCategoryCreateRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        return ok("response.success.created", adminAppService.createCategory(request, principal.userId(),
                AuditRequestContext.from(httpRequest)));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Update category (admin app)")
    @PutMapping("/categories/{id}")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<SoftwareCategoryResponse> updateCategory(
            @PathVariable Long id,
            @Valid @RequestBody SoftwareCategoryUpdateRequest request,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        return ok("response.success.updated", adminAppService.updateCategory(id, request, principal.userId(),
                AuditRequestContext.from(httpRequest)));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Delete category (admin app)")
    @DeleteMapping("/categories/{id}")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<MessageResponse> deleteCategory(
            @PathVariable Long id,
            @AuthenticationPrincipal PlatformPrincipal principal,
            HttpServletRequest httpRequest) {
        adminAppService.deleteCategory(id, principal.userId(), AuditRequestContext.from(httpRequest));
        return ok("response.success.deleted", new MessageResponse("Category deleted"));
    }

    private SoftwareAppSummaryResponse toSummary(SoftwareApplication app) {
        return new SoftwareAppSummaryResponse(app.getId(), app.getSlug(), app.getName(),
                app.getDescription(), app.getIconObjectKey(), app.getIconVersion(), app.getCategoryCode(), null,
                app.getCreatedAt());
    }
}
