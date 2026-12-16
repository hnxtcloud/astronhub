package com.iflytek.skillhub.controller.portal;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.software.SoftwareAppAdminSummaryResponse;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.SoftwareIconService;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
public class SoftwareIconController extends BaseApiController {
    private final SoftwareIconService icons;

    public SoftwareIconController(SoftwareIconService icons, ApiResponseFactory responses) {
        super(responses);
        this.icons = icons;
    }

    @GetMapping(value = "/api/v1/software/apps/{id}/icon/{version}", produces = MediaType.IMAGE_PNG_VALUE)
    @Operation(summary = "Read the current icon of a visible software application")
    public ResponseEntity<byte[]> icon(@PathVariable Long id, @PathVariable String version,
                                       @AuthenticationPrincipal PlatformPrincipal principal) throws IOException {
        boolean admin = principal != null && (principal.platformRoles().contains("SOFTWARE_ADMIN")
                || principal.platformRoles().contains("SUPER_ADMIN"));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_PNG)
                .body(icons.read(id, version, principal != null, admin));
    }

    @PostMapping(value = "/api/v1/admin/software/apps/{id}/icon", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    @Operation(summary = "Set or replace a software application icon")
    public ApiResponse<SoftwareAppAdminSummaryResponse> replaceSoftwareIcon(
            @PathVariable Long id, @RequestPart("file") MultipartFile file,
            @AuthenticationPrincipal PlatformPrincipal principal, HttpServletRequest request) {
        return ok("response.success.updated", icons.update(id, file, principal.userId(), AuditRequestContext.from(request)));
    }

    @DeleteMapping("/api/v1/admin/software/apps/{id}/icon")
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    @Operation(summary = "Restore the default software application icon")
    public ApiResponse<SoftwareAppAdminSummaryResponse> resetSoftwareIcon(
            @PathVariable Long id, @AuthenticationPrincipal PlatformPrincipal principal, HttpServletRequest request) {
        return ok("response.success.updated", icons.update(id, null, principal.userId(), AuditRequestContext.from(request)));
    }
}
