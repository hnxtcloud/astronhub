package com.iflytek.skillhub.controller.portal;

import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.domain.mcp.McpVisibility;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.mcp.McpLocalPackage;
import com.iflytek.skillhub.dto.mcp.McpManagementDtos.McpEntryView;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.mcp.McpPackageService;
import io.swagger.v3.oas.annotations.Operation;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.util.List;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
public class McpPackageController extends BaseApiController {
    private final McpPackageService packages;

    public McpPackageController(ApiResponseFactory responses, McpPackageService packages) {
        super(responses);
        this.packages = packages;
    }

    @PostMapping(value = "/api/v1/mcp-management/packages/inspect", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "Inspect local MCP files without executing or persisting them")
    public ApiResponse<McpLocalPackage> inspectMcpPackage(@RequestPart List<MultipartFile> files,
            @RequestParam(required = false) String entrypoint) {
        return ok("response.success.read", packages.inspect(files, entrypoint));
    }

    @PostMapping(value = "/api/v1/mcp-management/packages", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "Upload a local MCP distribution as a new entry or revision and submit it for review")
    public ApiResponse<McpEntryView> submitMcpPackage(@RequestPart List<MultipartFile> files,
            @RequestParam(required = false) String entrypoint, @RequestParam(required = false) Long entryId,
            @RequestParam(required = false) Long namespaceId, @RequestParam(required = false) String slug,
            @RequestParam(required = false) String displayName, @RequestParam(defaultValue = "PRIVATE") McpVisibility visibility,
            HttpServletRequest http) throws IOException {
        return ok("response.success.created", packages.submit(files, entrypoint, entryId, namespaceId,
                slug, displayName, visibility, McpManagementController.actor(http), AuditRequestContext.from(http)));
    }

    @GetMapping(value = "/api/v1/mcp-servers/{namespace}/{slug}/packages/{revision}/{sha256}",
            produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    @Operation(summary = "Download an artifact of the current visible published MCP revision")
    public ResponseEntity<InputStreamResource> downloadMcpPackage(@PathVariable String namespace,
            @PathVariable String slug, @PathVariable int revision, @PathVariable String sha256, HttpServletRequest http) {
        var download = packages.download(namespace, slug, revision, sha256,
                McpManagementController.actor(http), AuditRequestContext.from(http));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("Content-Disposition", "attachment")
                .contentLength(download.size()).body(new InputStreamResource(download.stream()));
    }
}
