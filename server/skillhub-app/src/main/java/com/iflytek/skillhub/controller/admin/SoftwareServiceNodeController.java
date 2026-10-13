package com.iflytek.skillhub.controller.admin;

import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.software.SoftwareServiceNodeResponse;
import com.iflytek.skillhub.repository.SoftwareServiceNodeQueryRepository;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.dto.software.SoftwareServiceNodeRetireRequest;
import com.iflytek.skillhub.service.SoftwareServiceNodeAdminService;
import com.iflytek.skillhub.service.AuditRequestContext;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/admin/software/settings/nodes")
public class SoftwareServiceNodeController extends BaseApiController {
    private final SoftwareServiceNodeQueryRepository nodes;
    private final SoftwareServiceNodeAdminService administration;
    public SoftwareServiceNodeController(ApiResponseFactory responses, SoftwareServiceNodeQueryRepository nodes,
                                          SoftwareServiceNodeAdminService administration) {
        super(responses); this.nodes = nodes; this.administration = administration;
    }
    @io.swagger.v3.oas.annotations.Operation(summary = "List backend service capacity reports")
    @GetMapping
    @PreAuthorize("hasAnyRole('SOFTWARE_ADMIN', 'SUPER_ADMIN')")
    public ApiResponse<List<SoftwareServiceNodeResponse>> list() { return ok("response.success.read", nodes.list()); }

    @io.swagger.v3.oas.annotations.Operation(summary = "Retire an offline backend service node")
    @PostMapping("/{nodeId}/retire")
    @PreAuthorize("hasRole('SUPER_ADMIN')")
    public ApiResponse<Void> retire(@PathVariable String nodeId, @Valid @RequestBody SoftwareServiceNodeRetireRequest request,
                                    @AuthenticationPrincipal PlatformPrincipal principal, HttpServletRequest httpRequest) {
        administration.retire(nodeId, request.reason(), principal.userId(), AuditRequestContext.from(httpRequest));
        return ok("response.success.updated", null);
    }
}
