package com.iflytek.skillhub.controller.admin;
import com.iflytek.skillhub.domain.software.service.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.jdbc.core.JdbcTemplate;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.software.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.List;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
@SpringBootTest(properties = "skillhub.software.node.reporting-enabled=false")
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class SoftwareNodeSettingsApiTest {
    @Autowired SoftwarePolicyRevisionRepository revisions;
    @Autowired SoftwarePolicyStateRepository states;
    @Autowired SoftwareServiceNodeRepository nodes;
    @Autowired ObjectMapper mapper;
    @Autowired SoftwareServiceNodeRegistry registry;
    @Autowired SoftwarePolicyService policies;
    @Autowired SoftwareStorageAccountRepository accounts;
    @BeforeEach void seedPolicy() {
        var initial = revisions.save(new SoftwarePolicyRevision(1, SoftwarePolicyConfig.SCHEMA_VERSION,
                SoftwarePolicyConfigJson.toJson(SoftwarePolicyConfig.defaults()), "system", "test seed"));
        states.save(new SoftwarePolicyState(initial.getId()));
        accounts.save(new SoftwareStorageAccount(10L * 1024 * 1024 * 1024, 5L * 1024 * 1024 * 1024));
    }
    private Map<String,Object> config(long chunk) {
        var fields = new java.util.LinkedHashMap<>(SoftwarePolicyConfigJson.toFieldMap(
                SoftwarePolicyConfigJson.toJson(SoftwarePolicyConfig.defaults())));
        fields.put("chunkSizeBytes", chunk);
        return fields;
    }
    @Test void previewsAndUpdatesUseTheSmallerReportedNodeCap() throws Exception {
        nodes.save(new SoftwareServiceNode("large", 64L * 1024 * 1024, 1, Instant.now()));
        nodes.save(new SoftwareServiceNode("small", 16L * 1024 * 1024, 1, Instant.now()));
        preview(12L * 1024 * 1024, true);
        mvc.perform(post("/api/v1/admin/software/settings/validate").with(user("reader").roles("SOFTWARE_ADMIN"))
                .with(csrf()).contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("config", config(32L * 1024 * 1024)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.valid").value(false))
                .andExpect(jsonPath("$.data.violations[0].field").value("chunkSizeBytes"));
    }

    @Autowired MockMvc mvc;
    @Test void settingsHealthShowsNoReportsAsUnknownInsteadOfStaticDefaults() throws Exception {
        mvc.perform(get("/api/v1/admin/software/settings/nodes").with(user("reader").roles("SOFTWARE_ADMIN")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
    }

    private org.springframework.test.web.servlet.request.RequestPostProcessor admin(String role) {
        var principal = new PlatformPrincipal("admin", "admin", "admin@example.com", "", "local", Set.of(role));
        return authentication(new UsernamePasswordAuthenticationToken(principal, null,
                List.of(new SimpleGrantedAuthority("ROLE_" + role))));
    }
    private void preview(long chunk, boolean valid) throws Exception {
        mvc.perform(post("/api/v1/admin/software/settings/validate").with(admin("SUPER_ADMIN"))
                .with(csrf()).contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("config", config(chunk)))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.valid").value(valid));
    }
    @Test void unknownOrStaleReportsBlockExpansionButAllowLowering() throws Exception {
        preview(16L * 1024 * 1024, false);
        nodes.save(new SoftwareServiceNode("unknown", 0, 1, Instant.now()));
        preview(16L * 1024 * 1024, false);
        nodes.deleteById("unknown");
        nodes.save(new SoftwareServiceNode("stale", 64L * 1024 * 1024, 1, Instant.now().minusSeconds(60)));
        preview(16L * 1024 * 1024, false);
        preview(5L * 1024 * 1024, true);
    }
    @Test void updateAndRollbackShareThePreviewCapabilityBoundary() throws Exception {
        nodes.save(new SoftwareServiceNode("small", 16L * 1024 * 1024, 1, Instant.now()));
        nodes.save(new SoftwareServiceNode("large", 64L * 1024 * 1024, 1, Instant.now()));
        mvc.perform(put("/api/v1/admin/software/settings").with(admin("SUPER_ADMIN")).with(csrf())
                .contentType("application/json").content(mapper.writeValueAsString(Map.of(
                        "config", config(32L * 1024 * 1024), "expectedRevision", 1, "changeReason", "expand"))))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/v1/admin/software/settings").with(admin("SUPER_ADMIN")).with(csrf())
                .contentType("application/json").content(mapper.writeValueAsString(Map.of(
                        "config", config(5L * 1024 * 1024), "expectedRevision", 1, "changeReason", "lower"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.revision").value(2));
        nodes.save(new SoftwareServiceNode("small", 16L * 1024 * 1024, 1, Instant.now().minusSeconds(60)));
        mvc.perform(post("/api/v1/admin/software/settings/rollback").with(admin("SUPER_ADMIN")).with(csrf())
                .contentType("application/json").content("{\"fromRevision\":1,\"expectedRevision\":2,\"changeReason\":\"restore\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/admin/software/settings").with(admin("SUPER_ADMIN")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.revision").value(2));
    }
    @Test void reportsExposeActualLastSeenRevisionAndCapacity() throws Exception {
        nodes.save(new SoftwareServiceNode("old-node", 16777216, 19, Instant.parse("2026-01-01T00:00:00Z")));
        mvc.perform(get("/api/v1/admin/software/settings/nodes").with(admin("SOFTWARE_ADMIN")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].reportedPolicyRevision").value(19))
                .andExpect(jsonPath("$.data[0].requestBodyLimitBytes").value(16777216))
                .andExpect(jsonPath("$.data[0].lastSeenAt").value("2026-01-01T00:00:00Z"))
                .andExpect(jsonPath("$.data[0].online").value(false));
    }
    @Test void onlySuperAdminCanRetireOfflineNodesAndOnlineNodesAreProtected() throws Exception {
        nodes.save(new SoftwareServiceNode("node", 16777216, 1, Instant.now()));
        mvc.perform(post("/api/v1/admin/software/settings/nodes/node/retire").with(admin("SOFTWARE_ADMIN"))
                .with(csrf()).contentType("application/json").content("{\"reason\":\"scale down\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/admin/software/settings/nodes/node/retire").with(admin("SUPER_ADMIN"))
                .with(csrf()).contentType("application/json").content("{\"reason\":\"scale down\"}"))
                .andExpect(status().isConflict());
        nodes.save(new SoftwareServiceNode("node", 16777216, 1, Instant.now().minusSeconds(60)));
        mvc.perform(post("/api/v1/admin/software/settings/nodes/node/retire").with(admin("SUPER_ADMIN"))
                .with(csrf()).contentType("application/json").content("{\"reason\":\"scale down\"}"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/admin/software/settings/nodes").with(admin("SUPER_ADMIN")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
    }
    @Test void previewAllowsQuotaBelowCommittedUsageAndExplainsTheExcess() throws Exception {
        var candidate = config(8L * 1024 * 1024);
        candidate.put("totalQuotaBytes", 10L * 1024 * 1024 * 1024);
        mvc.perform(post("/api/v1/admin/software/settings/validate").with(admin("SUPER_ADMIN"))
                .with(csrf()).contentType("application/json")
                .content(mapper.writeValueAsString(Map.of("config", candidate))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.valid").value(true))
                .andExpect(jsonPath("$.data.impact.usedBytes").value(10737418240L))
                .andExpect(jsonPath("$.data.impact.reservedBytes").value(5368709120L))
                .andExpect(jsonPath("$.data.impact.availableBytes").value(0))
                .andExpect(jsonPath("$.data.impact.quotaExceededBytes").value(5368709120L));
    }

    @Test void sameNodeReportsTheAuthoritativeRevisionAfterPolicyChangesWithoutDuplicateRegistration() throws Exception {
        registry.report("stable-instance", 16777216);
        policies.update(1L, SoftwarePolicyConfig.defaults(), "admin", "no-op audited revision");
        registry.report("stable-instance", 16777216);
        mvc.perform(get("/api/v1/admin/software/settings/nodes").with(admin("SOFTWARE_ADMIN")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].reportedPolicyRevision").value(2))
                .andExpect(jsonPath("$.data[0].online").value(true));
    }
}
