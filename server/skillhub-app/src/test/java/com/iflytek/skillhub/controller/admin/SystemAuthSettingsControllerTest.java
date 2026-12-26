package com.iflytek.skillhub.controller.admin;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.auth.settings.SystemSetting;
import com.iflytek.skillhub.auth.settings.SystemSettingRepository;
import com.iflytek.skillhub.domain.namespace.NamespaceMemberRepository;
import com.iflytek.skillhub.dto.ExternalRoleGrantCreateRequest;
import com.iflytek.skillhub.dto.SystemAuthSettingsResponse;
import com.iflytek.skillhub.dto.SystemAuthSettingsUpdateRequest;
import com.iflytek.skillhub.service.SystemAuthSettingsAppService;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SystemAuthSettingsControllerTest {
    @Autowired private MockMvc mockMvc;
    @Autowired private SystemSettingRepository settings;
    @MockBean private SystemAuthSettingsAppService service;
    @MockBean private NamespaceMemberRepository namespaceMemberRepository;

    @Test
    void superAdminCanChangeSettings() throws Exception {
        when(service.updateLocalSettings(any(), eq("admin"), any()))
                .thenReturn(new SystemAuthSettingsResponse(false, true, 1L, Instant.now()));

        mockMvc.perform(put("/api/v1/admin/system-config/auth/local")
                        .with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json")
                        .content("""
                                {"passwordLoginEnabled":false,"selfRegistrationEnabled":true,"version":0}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.passwordLoginEnabled").value(false));
    }

    @Test
    void nonSuperAdminCannotChangeSettingsOrCreateGrant() throws Exception {
        mockMvc.perform(put("/api/v1/admin/system-config/auth/local")
                        .with(authentication(auth("USER_ADMIN"))).with(csrf())
                        .contentType("application/json")
                        .content("""
                                {"passwordLoginEnabled":false,"selfRegistrationEnabled":true,"version":0}
                                """))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/v1/admin/system-config/role-grants")
                        .with(authentication(auth("USER_ADMIN"))).with(csrf())
                        .contentType("application/json")
                        .content("""
                                {"providerCode":"feishu","email":"admin@example.com","roleCode":"SUPER_ADMIN"}
                                """))
                .andExpect(status().isForbidden());
        verify(service, never()).updateLocalSettings(any(SystemAuthSettingsUpdateRequest.class), any(), any());
        verify(service, never()).createRule(any(ExternalRoleGrantCreateRequest.class), any(), any());
    }

    @Test
    @Transactional
    void cliCanDiscoverTheRegistryBeforeLoggingIn() throws Exception {
        settings.saveAndFlush(new SystemSetting("cli.dependencySources",
                Map.of("npmRegistry", "http://npm.internal/repository/npm/")));

        mockMvc.perform(get("/api/v1/cli/dependency-sources"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.npmRegistry").value("http://localhost/api/v1/cli/dependency-proxy/npm/"))
                .andExpect(jsonPath("$.data.mavenRepository").value(""))
                .andExpect(jsonPath("$.data.pypiIndex").value(""))
                .andExpect(jsonPath("$.data.goProxy").value(""))
                .andExpect(jsonPath("$.data.version").doesNotExist());
    }

    @Test
    @Transactional
    void savingDependencySourcesRequiresSuperAdminAndCsrf() throws Exception {
        String path = "/api/v1/admin/system-config/dependency-sources";
        String body = """
                {"npmRegistry":"http://npm.internal/repository/npm/",
                 "pypiIndex":"https://python.internal/simple/","goProxy":"https://go.internal/",
                 "mavenRepository":"http://maven.internal/repository/maven-public/","version":0}
                """;
        settings.saveAndFlush(new SystemSetting("cli.dependencySources", Map.of()));

        mockMvc.perform(get(path).with(authentication(auth("USER_ADMIN"))))
                .andExpect(status().isForbidden());
        mockMvc.perform(put(path).with(authentication(auth("USER_ADMIN"))).with(csrf())
                        .contentType("application/json").content(body))
                .andExpect(status().isForbidden());
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN")))
                        .contentType("application/json").content(body))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.version").value(1));
        mockMvc.perform(get("/api/v1/cli/dependency-sources"))
                .andExpect(jsonPath("$.data.pypiIndex").value("http://localhost/api/v1/cli/dependency-proxy/pypi/"))
                .andExpect(jsonPath("$.data.goProxy").value("http://localhost/api/v1/cli/dependency-proxy/go/"))
                .andExpect(jsonPath("$.data.npmRegistry").value("http://localhost/api/v1/cli/dependency-proxy/npm/"))
                .andExpect(jsonPath("$.data.mavenRepository").value("http://localhost/api/v1/cli/dependency-proxy/maven/"));
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content("""
                                {"npmRegistry":"","version":1}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.npmRegistry").value(""))
                .andExpect(jsonPath("$.data.pypiIndex").value("https://python.internal/simple/"))
                .andExpect(jsonPath("$.data.goProxy").value("https://go.internal/"))
                .andExpect(jsonPath("$.data.mavenRepository").value("http://maven.internal/repository/maven-public/"));
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content(body))
                .andExpect(status().isConflict());
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content("""
                                {"npmRegistry":"https://name:password@npm.internal","version":2}
                                """))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content("""
                                {"npmRegistry":"","mavenRepository":"https://name:password@maven.internal","version":2}
                                """))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content("""
                                {"npmRegistry":"","pypiIndex":"https://user:password@index.internal","version":2}
                                """))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content("""
                                {"npmRegistry":"","goProxy":"https://go.internal/,direct","version":2}
                                """))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put(path).with(authentication(auth("SUPER_ADMIN"))).with(csrf())
                        .contentType("application/json").content("""
                                {"npmRegistry":"","mavenRepository":"","pypiIndex":"","goProxy":"","version":2}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.mavenRepository").value(""))
                .andExpect(jsonPath("$.data.pypiIndex").value(""))
                .andExpect(jsonPath("$.data.goProxy").value(""))
                .andExpect(jsonPath("$.data.version").value(3));
    }

    private UsernamePasswordAuthenticationToken auth(String role) {
        PlatformPrincipal principal = new PlatformPrincipal("admin", "admin", "a@example.com", "", "github", Set.of(role));
        return new UsernamePasswordAuthenticationToken(principal, null,
                List.of(new SimpleGrantedAuthority("ROLE_" + role)));
    }
}
