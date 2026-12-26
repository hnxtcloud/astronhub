package com.iflytek.skillhub.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DependencySourceProxyServiceTest {
    private static HttpServer upstream;

    @BeforeAll
    static void startUpstream() throws Exception {
        upstream = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        upstream.createContext("/registry/@scope/pkg", exchange -> {
            byte[] body = ("{\"name\":\"@scope/pkg\",\"dist\":{\"tarball\":\""
                    + "http://127.0.0.1:" + upstream.getAddress().getPort()
                    + "/registry/pkg/-/pkg-1.0.0.tgz\"}}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        upstream.start();
    }

    @AfterAll
    static void stopUpstream() {
        upstream.stop(0);
    }

    @Test
    void rewritesNpmTarballsToTheXthubRelay() throws Exception {
        DependencySourcesAppService sources = mock(DependencySourcesAppService.class);
        when(sources.source("npm")).thenReturn("http://127.0.0.1:" + upstream.getAddress().getPort() + "/registry/");
        DependencySourceProxyService service = new DependencySourceProxyService(sources, new ObjectMapper());
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/cli/dependency-proxy/npm/@scope/pkg");
        MockHttpServletResponse response = new MockHttpServletResponse();

        service.relay("npm", request, response, "http://hub.test/api/v1/cli/dependency-proxy/npm/");

        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsString())
                .contains("http://hub.test/api/v1/cli/dependency-proxy/npm/pkg/-/pkg-1.0.0.tgz")
                .doesNotContain("127.0.0.1:" + upstream.getAddress().getPort());
    }
}
