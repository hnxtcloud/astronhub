package com.iflytek.skillhub.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Service;

/**
 * Streams configured dependency repositories through xthub. The upstream URL comes only from
 * the administrator-managed dependency source setting, so request paths cannot become an open
 * proxy or make the server follow arbitrary redirects.
 */
@Service
public class DependencySourceProxyService {
    private static final int MAX_REWRITABLE_METADATA_BYTES = 16 * 1024 * 1024;
    private static final List<String> FORWARDED_REQUEST_HEADERS = List.of(
            HttpHeaders.ACCEPT, HttpHeaders.RANGE, HttpHeaders.IF_NONE_MATCH, HttpHeaders.IF_MODIFIED_SINCE);
    private static final List<String> COPIED_RESPONSE_HEADERS = List.of(
            HttpHeaders.CONTENT_TYPE, HttpHeaders.CACHE_CONTROL, HttpHeaders.ETAG,
            HttpHeaders.LAST_MODIFIED, HttpHeaders.EXPIRES, HttpHeaders.CONTENT_RANGE,
            HttpHeaders.ACCEPT_RANGES, HttpHeaders.CONTENT_DISPOSITION);

    private final DependencySourcesAppService sources;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    public DependencySourceProxyService(DependencySourcesAppService sources, ObjectMapper mapper) {
        this.sources = sources;
        this.mapper = mapper;
    }

    public void relay(String source, HttpServletRequest request, HttpServletResponse response, String proxyBase)
            throws IOException {
        String configured = sources.source(source);
        if (configured.isBlank()) {
            response.sendError(HttpServletResponse.SC_NOT_FOUND);
            return;
        }
        URI upstream = URI.create(configured);
        String relativePath = relativePath(request, source);
        URI target = targetUri(upstream, relativePath, request.getQueryString());
        HttpRequest.Builder requestBuilder = HttpRequest.newBuilder(target)
                .timeout(Duration.ofSeconds(60));
        FORWARDED_REQUEST_HEADERS.forEach(name -> {
            String value = request.getHeader(name);
            if (value != null && !value.isBlank()) requestBuilder.header(name, value);
        });
        HttpRequest upstreamRequest = requestBuilder.method(request.getMethod(), HttpRequest.BodyPublishers.noBody()).build();
        HttpResponse<InputStream> upstreamResponse;
        try {
            upstreamResponse = http.send(upstreamRequest, HttpResponse.BodyHandlers.ofInputStream());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            response.sendError(HttpServletResponse.SC_BAD_GATEWAY, "Dependency source request interrupted");
            return;
        } catch (IOException failure) {
            response.sendError(HttpServletResponse.SC_BAD_GATEWAY, "Dependency source is unavailable");
            return;
        }

        try (InputStream body = upstreamResponse.body()) {
            response.setStatus(upstreamResponse.statusCode());
            copyResponseHeaders(upstreamResponse, response);
            boolean rewriteMetadata = "npm".equals(source)
                    && request.getMethod().equalsIgnoreCase("GET")
                    && upstreamResponse.statusCode() == HttpServletResponse.SC_OK
                    && isJson(upstreamResponse.headers().firstValue(HttpHeaders.CONTENT_TYPE).orElse(""));
            if (rewriteMetadata) {
                byte[] bytes = body.readNBytes(MAX_REWRITABLE_METADATA_BYTES + 1);
                if (bytes.length <= MAX_REWRITABLE_METADATA_BYTES) {
                    byte[] rewritten = rewriteNpmMetadata(bytes, upstream, proxyBase);
                    response.setContentLengthLong(rewritten.length);
                    response.getOutputStream().write(rewritten);
                    return;
                }
            }
            body.transferTo(response.getOutputStream());
        }
    }

    private static String relativePath(HttpServletRequest request, String source) throws IOException {
        String prefix = request.getContextPath() + "/api/v1/cli/dependency-proxy/" + source;
        String requestUri = request.getRequestURI();
        if (!requestUri.startsWith(prefix)) throw new IOException("Invalid dependency proxy path");
        String path = requestUri.substring(prefix.length());
        if (path.isEmpty()) path = "/";
        if (!path.startsWith("/") || path.startsWith("//") || path.contains("\\")
                || path.contains("..") || path.matches("(?i).*%(?:2e|5c).*")
                || path.contains("\r") || path.contains("\n")) {
            throw new IOException("Invalid dependency proxy path");
        }
        return path;
    }

    private static URI targetUri(URI upstream, String path, String query) throws IOException {
        String basePath = upstream.getPath() == null || upstream.getPath().isEmpty() ? "/" : upstream.getPath();
        if (!basePath.endsWith("/")) basePath += "/";
        URI target = URI.create(upstream.getScheme() + "://" + upstream.getRawAuthority()
                + basePath + path.substring(1) + (query == null || query.isEmpty() ? "" : "?" + query));
        if (!sameOrigin(upstream, target) || !target.getPath().startsWith(basePath)) {
            throw new IOException("Invalid dependency proxy target");
        }
        return target;
    }

    private static boolean sameOrigin(URI left, URI right) {
        return left.getScheme().equalsIgnoreCase(right.getScheme())
                && left.getHost().equalsIgnoreCase(right.getHost())
                && left.getPort() == right.getPort();
    }

    private static void copyResponseHeaders(HttpResponse<InputStream> upstream, HttpServletResponse response) {
        COPIED_RESPONSE_HEADERS.forEach(name -> upstream.headers().firstValue(name)
                .ifPresent(value -> response.setHeader(name, value)));
        // A rewritten JSON body has a different size. Streaming responses must not inherit an
        // upstream Content-Length that would truncate or hang the client.
        response.setHeader(HttpHeaders.CONTENT_LENGTH, null);
    }

    private byte[] rewriteNpmMetadata(byte[] bytes, URI upstream, String proxyBase) throws IOException {
        JsonNode root;
        try {
            root = mapper.readTree(bytes);
        } catch (Exception invalidJson) {
            return bytes;
        }
        rewriteTarballs(root, upstream, proxyBase);
        return mapper.writeValueAsBytes(root);
    }

    private void rewriteTarballs(JsonNode node, URI upstream, String proxyBase) {
        if (node.isObject()) {
            Iterator<Map.Entry<String, JsonNode>> fields = node.fields();
            while (fields.hasNext()) {
                Map.Entry<String, JsonNode> field = fields.next();
                if ("tarball".equals(field.getKey()) && field.getValue().isTextual()) {
                    String rewritten = rewriteTarball(field.getValue().textValue(), upstream, proxyBase);
                    if (rewritten != null) ((ObjectNode) node).put(field.getKey(), rewritten);
                } else {
                    rewriteTarballs(field.getValue(), upstream, proxyBase);
                }
            }
        } else if (node.isArray()) {
            node.forEach(child -> rewriteTarballs(child, upstream, proxyBase));
        }
    }

    private static String rewriteTarball(String value, URI upstream, String proxyBase) {
        try {
            URI tarball = URI.create(value);
            if (!sameOrigin(upstream, tarball)) return null;
            String basePath = upstream.getPath() == null || upstream.getPath().isEmpty() ? "/" : upstream.getPath();
            if (!basePath.endsWith("/")) basePath += "/";
            if (!tarball.getPath().startsWith(basePath)) return null;
            String relative = tarball.getRawPath().substring(basePath.length());
            String rewritten = proxyBase + relative;
            if (tarball.getRawQuery() != null) rewritten += "?" + tarball.getRawQuery();
            return rewritten;
        } catch (IllegalArgumentException invalidUrl) {
            return null;
        }
    }

    private static boolean isJson(String contentType) {
        return contentType.toLowerCase(java.util.Locale.ROOT).startsWith("application/json")
                || contentType.toLowerCase(java.util.Locale.ROOT).contains("+json");
    }
}
