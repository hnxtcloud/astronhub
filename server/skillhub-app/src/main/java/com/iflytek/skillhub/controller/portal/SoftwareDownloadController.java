package com.iflytek.skillhub.controller.portal;

import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.software.SoftwareDownloadSessionResponse;
import com.iflytek.skillhub.service.SoftwareDownloadAppService;
import com.iflytek.skillhub.service.SoftwareDownloadAppService.DownloadTarget;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Site-authenticated download entry. Range, If-Range, HEAD, 200/206/416
 * semantics follow the transfer spec; bytes always stream through the storage
 * layer with a bounded buffer, never a whole-object array. Downloads remain
 * session-scoped: every request re-checks login and publication state.
 */
@RestController
@RequestMapping("/api/v1/software")
public class SoftwareDownloadController extends BaseApiController {

    private static final int STREAM_BUFFER_BYTES = 8 * 1024 * 1024;

    private final SoftwareDownloadAppService downloadAppService;

    public SoftwareDownloadController(SoftwareDownloadAppService downloadAppService,
                                      ApiResponseFactory responseFactory) {
        super(responseFactory);
        this.downloadAppService = downloadAppService;
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Create an authenticated software download session",
            description = "Requires a published application and package. The session belongs to the current user; every download request revalidates ownership, expiry and publication.")
    @PostMapping("/packages/{packageId}/download-sessions")
    @PreAuthorize("isAuthenticated()")
    public ApiResponse<SoftwareDownloadSessionResponse> createDownloadSession(
            @PathVariable Long packageId,
            @AuthenticationPrincipal PlatformPrincipal principal) {
        return ok("response.success.created",
                downloadAppService.createSession(packageId, principal.userId()));
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Download package bytes or read download headers",
            description = "GET streams application/octet-stream; HEAD returns the same selected status and headers without a response body. Supports a single byte Range and an ETag If-Range validator. A nonmatching If-Range returns the full-object 200 response. Every request requires the session owner and current publication state.")
    @io.swagger.v3.oas.annotations.responses.ApiResponses({
        @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "200",
                description = "Full object for GET; headers only for HEAD. Includes ETag, Accept-Ranges, Content-Length and Content-Disposition.",
                content = @io.swagger.v3.oas.annotations.media.Content(mediaType = "application/octet-stream",
                        schema = @io.swagger.v3.oas.annotations.media.Schema(type = "string", format = "binary"))),
        @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "206",
                description = "Selected byte range for GET; headers only for HEAD. Content-Range identifies start, end and total object length.",
                content = @io.swagger.v3.oas.annotations.media.Content(mediaType = "application/octet-stream",
                        schema = @io.swagger.v3.oas.annotations.media.Schema(type = "string", format = "binary"))),
        @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "416",
                description = "Unsatisfiable range. Content-Range is bytes */<object length>; no response body.",
                content = @io.swagger.v3.oas.annotations.media.Content),
        @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "404",
                description = "Session absent, expired or owned by another user, or application/package unavailable.",
                content = @io.swagger.v3.oas.annotations.media.Content)
    })
    @RequestMapping(value = "/downloads/{sessionId}", method = {org.springframework.web.bind.annotation.RequestMethod.GET,
            org.springframework.web.bind.annotation.RequestMethod.HEAD})
    @PreAuthorize("isAuthenticated()")
    public void download(@PathVariable String sessionId,
                         @RequestHeader(value = "Range", required = false) String rangeHeader,
                         @RequestHeader(value = "If-Range", required = false) String ifRange,
                         @AuthenticationPrincipal PlatformPrincipal principal,
                         HttpServletRequest request,
                         HttpServletResponse response) throws Exception {
        DownloadTarget target = downloadAppService.open(sessionId, principal.userId());
        String etag = "\"" + target.revision().getSha256() + "\"";
        boolean headOnly = "HEAD".equalsIgnoreCase(request.getMethod());
        response.setHeader("ETag", etag);
        response.setHeader("Accept-Ranges", "bytes");
        response.setContentType("application/octet-stream");
        response.setHeader("Content-Disposition", "attachment; filename*=UTF-8''"
                + java.net.URLEncoder.encode(target.revision().getFileName(), StandardCharsets.UTF_8)
                .replace("+", "%20"));

        // A stale validator makes Range irrelevant, including an unsatisfiable range.
        boolean ifRangePresent = ifRange != null && !ifRange.isBlank();
        boolean ifRangeMatches = ifRangePresent && ifRange.trim().equals(etag);
        if (ifRangePresent && !ifRangeMatches) {
            serveFullObject(target, response, headOnly);
            return;
        }
        SoftwareRangeParser.RangeResult range = SoftwareRangeParser.parse(rangeHeader, target.byteSize());
        if (range instanceof SoftwareRangeParser.RangeResult.Unsatisfiable) {
            response.setStatus(HttpServletResponse.SC_REQUESTED_RANGE_NOT_SATISFIABLE);
            response.setHeader("Content-Range", "bytes */" + target.byteSize());
            return;
        }
        if (!(range instanceof SoftwareRangeParser.RangeResult.Single single)) {
            serveFullObject(target, response, headOnly);
            return;
        }
        serveRange(target, single, response, headOnly);
    }

    private void serveFullObject(DownloadTarget target, HttpServletResponse response,
                                 boolean headOnly) throws Exception {
        response.setStatus(HttpServletResponse.SC_OK);
        response.setContentLengthLong(target.byteSize());
        if (headOnly) {
            return;
        }
        try (InputStream in = downloadAppService.openRange(target, 0, target.byteSize());
             OutputStream out = response.getOutputStream()) {
            in.transferTo(out);
        }
    }

    private void serveRange(DownloadTarget target, SoftwareRangeParser.RangeResult.Single single,
                            HttpServletResponse response, boolean headOnly) throws Exception {
        long length = single.end() - single.start() + 1;
        response.setStatus(HttpServletResponse.SC_PARTIAL_CONTENT);
        response.setHeader("Content-Range",
                "bytes " + single.start() + "-" + single.end() + "/" + target.byteSize());
        response.setContentLengthLong(length);
        if (headOnly) {
            return;
        }
        try (InputStream in = downloadAppService.openRange(target, single.start(), length);
             OutputStream out = response.getOutputStream()) {
            in.transferTo(out);
        }
    }
}
