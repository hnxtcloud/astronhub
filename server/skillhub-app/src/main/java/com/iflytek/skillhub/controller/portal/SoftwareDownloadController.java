package com.iflytek.skillhub.controller.portal;

import com.iflytek.skillhub.controller.BaseApiController;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.dto.ApiResponse;
import com.iflytek.skillhub.dto.ApiResponseFactory;
import com.iflytek.skillhub.dto.software.SoftwareDownloadSessionResponse;
import com.iflytek.skillhub.ratelimit.RateLimit;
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
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;

/**
 * Session-based and guest software downloads with shared Range and HEAD
 * handling. Each request rechecks the current distribution policy.
 */
@RestController
@RequestMapping("/api/v1/software")
public class SoftwareDownloadController extends BaseApiController {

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
    @RequestMapping(value = "/downloads/{sessionId}", method = {RequestMethod.GET, RequestMethod.HEAD})
    @PreAuthorize("isAuthenticated()")
    public void download(@PathVariable String sessionId,
                         @RequestHeader(value = "Range", required = false) String rangeHeader,
                         @RequestHeader(value = "If-Range", required = false) String ifRange,
                         @AuthenticationPrincipal PlatformPrincipal principal,
                         HttpServletRequest request,
                         HttpServletResponse response) throws Exception {
        DownloadTarget target = downloadAppService.open(sessionId, principal.userId());
        serve(target, rangeHeader, ifRange, "HEAD".equalsIgnoreCase(request.getMethod()), response);
    }

    @io.swagger.v3.oas.annotations.Operation(summary = "Download a package from a guest-enabled application",
            description = "GET streams the published package; HEAD returns headers only. Both recheck guest access and publication and support Range and If-Range.",
            responses = {
                @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "200",
                        description = "Full object for GET, headers for HEAD.",
                        content = @io.swagger.v3.oas.annotations.media.Content(mediaType = "application/octet-stream",
                                schema = @io.swagger.v3.oas.annotations.media.Schema(type = "string", format = "binary"))),
                @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "206",
                        description = "Selected byte range.", content = @io.swagger.v3.oas.annotations.media.Content(
                                mediaType = "application/octet-stream",
                                schema = @io.swagger.v3.oas.annotations.media.Schema(type = "string", format = "binary"))),
                @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "404",
                        description = "Package unavailable.", content = @io.swagger.v3.oas.annotations.media.Content),
                @io.swagger.v3.oas.annotations.responses.ApiResponse(responseCode = "416",
                        description = "Unsatisfiable range.", content = @io.swagger.v3.oas.annotations.media.Content)
            })
    @RequestMapping(value = "/packages/{packageId}/download", method = {RequestMethod.GET, RequestMethod.HEAD})
    @RateLimit(category = "download", authenticated = 120, anonymous = 30)
    public void downloadGuestPackage(@PathVariable Long packageId,
                                     @RequestHeader(value = "Range", required = false) String rangeHeader,
                                     @RequestHeader(value = "If-Range", required = false) String ifRange,
                                     @AuthenticationPrincipal PlatformPrincipal principal,
                                     HttpServletRequest request,
                                     HttpServletResponse response) throws Exception {
        boolean headOnly = "HEAD".equalsIgnoreCase(request.getMethod());
        DownloadTarget target = downloadAppService.openGuestDownload(
                packageId, principal == null ? null : principal.userId(), headOnly);
        serve(target, rangeHeader, ifRange, headOnly, response);
    }

    private void serve(DownloadTarget target, String rangeHeader, String ifRange,
                       boolean headOnly, HttpServletResponse response) throws Exception {
        String etag = "\"" + target.revision().getSha256() + "\"";
        // A stale validator makes Range irrelevant, including an unsatisfiable range.
        String requestedRange = ifRange != null && !ifRange.isBlank() && !ifRange.trim().equals(etag)
                ? null : rangeHeader;
        SoftwareRangeParser.RangeResult range = SoftwareRangeParser.parse(requestedRange, target.byteSize());
        if (range instanceof SoftwareRangeParser.RangeResult.Unsatisfiable) {
            writeDownloadHeaders(target, etag, response);
            response.setStatus(HttpServletResponse.SC_REQUESTED_RANGE_NOT_SATISFIABLE);
            response.setHeader("Content-Range", "bytes */" + target.byteSize());
            return;
        }
        SoftwareRangeParser.RangeResult.Single single = range instanceof SoftwareRangeParser.RangeResult.Single partial
                ? partial : null;
        long start = single == null ? 0 : single.start();
        long length = single == null ? target.byteSize() : single.end() - start + 1;
        if (headOnly) {
            writeResponseHeaders(target, single, etag, length, response);
            return;
        }
        // Admit the stream before setting attachment headers, in case access changed mid-request.
        try (InputStream in = downloadAppService.openRange(target, start, length)) {
            writeResponseHeaders(target, single, etag, length, response);
            try (OutputStream out = response.getOutputStream()) {
                in.transferTo(out);
            }
        }
    }

    private void writeDownloadHeaders(DownloadTarget target, String etag, HttpServletResponse response) {
        response.setHeader("Cache-Control", "private, no-store");
        response.setHeader("ETag", etag);
        response.setHeader("Accept-Ranges", "bytes");
        response.setContentType("application/octet-stream");
        response.setHeader("Content-Disposition", "attachment; filename*=UTF-8''"
                + java.net.URLEncoder.encode(target.revision().getFileName(), StandardCharsets.UTF_8)
                .replace("+", "%20"));

    }

    private void writeResponseHeaders(DownloadTarget target, SoftwareRangeParser.RangeResult.Single range,
                                      String etag, long length, HttpServletResponse response) {
        writeDownloadHeaders(target, etag, response);
        response.setContentLengthLong(length);
        if (range == null) {
            response.setStatus(HttpServletResponse.SC_OK);
        } else {
            response.setStatus(HttpServletResponse.SC_PARTIAL_CONTENT);
            response.setHeader("Content-Range", "bytes " + range.start() + "-" + range.end() + "/" + target.byteSize());
        }
    }
}
