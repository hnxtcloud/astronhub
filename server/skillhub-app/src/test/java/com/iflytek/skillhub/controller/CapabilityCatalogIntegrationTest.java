package com.iflytek.skillhub.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.BDDMockito.given;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;

import com.iflytek.skillhub.auth.oauth.GitHubClaimsExtractor;
import com.iflytek.skillhub.auth.oauth.GitLabClaimsExtractor;
import com.iflytek.skillhub.auth.oauth.OAuthLoginFlowService;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.bootstrap.BuiltinSkillRemotePackageDownloader;
import com.iflytek.skillhub.domain.mcp.McpEntryRevision;
import com.iflytek.skillhub.domain.mcp.McpServerEntry;
import com.iflytek.skillhub.domain.mcp.McpVisibility;
import com.iflytek.skillhub.domain.namespace.Namespace;
import com.iflytek.skillhub.domain.namespace.NamespaceRole;
import com.iflytek.skillhub.domain.plugin.PluginProject;
import com.iflytek.skillhub.domain.plugin.PluginRelease;
import com.iflytek.skillhub.domain.plugin.PluginVisibility;
import com.iflytek.skillhub.domain.software.SoftwareApplication;
import com.iflytek.skillhub.domain.software.SoftwarePackageFormat;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.domain.software.SoftwareRelease;
import com.iflytek.skillhub.domain.software.SoftwareTargetArch;
import com.iflytek.skillhub.domain.software.SoftwareTargetOs;
import com.iflytek.skillhub.domain.user.UserAccount;
import com.iflytek.skillhub.dto.PageResponse;
import com.iflytek.skillhub.dto.catalog.CapabilityCatalogItem;
import com.iflytek.skillhub.dto.catalog.CapabilityCatalogItem.SoftwarePlatformVersion;
import com.iflytek.skillhub.dto.catalog.CapabilityType;
import com.iflytek.skillhub.repository.CapabilityCatalogQueryRepository;
import com.iflytek.skillhub.repository.SkillCatalogQuerySource;
import jakarta.persistence.EntityManager;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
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
@Transactional
class CapabilityCatalogIntegrationTest {
    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private CapabilityCatalogQueryRepository catalogQueryRepository;

    @Autowired
    private EntityManager entityManager;

    @MockBean
    private GitHubClaimsExtractor gitHubClaimsExtractor;

    @MockBean
    private GitLabClaimsExtractor gitLabClaimsExtractor;

    @MockBean
    private OAuthLoginFlowService oAuthLoginFlowService;

    @MockBean
    private BuiltinSkillRemotePackageDownloader builtinSkillRemotePackageDownloader;

    @MockBean
    private SkillCatalogQuerySource skillCatalogQuerySource;

    @Test
    void shouldPublishCatalogEndpointsAndExecuteTypedQueries() throws Exception {
        assertThat(catalogQueryRepository.findPlugins("", 0, 20, null, Map.of(), Set.of()).items()).isEmpty();
        assertThat(catalogQueryRepository.findMcpServers("", 0, 20, null, Map.of(), Set.of()).items()).isEmpty();

        String contract = mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertThat(contract)
                .contains("/api/v1/plugins")
                .contains("/api/v1/mcp-servers")
                .contains("/api/v1/catalog/search")
                .contains("CapabilityCatalogItem");

        String output = System.getProperty("astronhub.openapi.output");
        if (output != null && !output.isBlank()) {
            Files.writeString(Path.of(output), contract);
        }
    }

    @Test
    void shouldApplyPluginVisibilityAndPublishedReleaseRules() {
        CatalogFixture fixture = createFixture("plugin-team");
        publishPlugin(fixture, "public-plugin", "owner", PluginVisibility.PUBLIC, false, false);
        publishPlugin(fixture, "team-plugin", "owner", PluginVisibility.NAMESPACE_ONLY, false, false);
        publishPlugin(fixture, "private-plugin", "owner", PluginVisibility.PRIVATE, false, false);
        publishPlugin(fixture, "hidden-plugin", "owner", PluginVisibility.PUBLIC, true, false);
        publishPlugin(fixture, "archived-plugin", "owner", PluginVisibility.PUBLIC, false, true);
        createDraftLatestPlugin(fixture, "draft-plugin", "owner");
        entityManager.flush();
        entityManager.clear();

        assertPluginSlugs("other", Map.of(), Set.of(), "public-plugin");
        assertPluginSlugs("member", Map.of(fixture.namespaceId(), NamespaceRole.MEMBER), Set.of(),
                "public-plugin", "team-plugin");
        assertPluginSlugs("owner", Map.of(), Set.of(), "public-plugin");
        assertPluginSlugs("owner", Map.of(fixture.namespaceId(), NamespaceRole.MEMBER), Set.of(),
                "private-plugin", "public-plugin", "team-plugin");
        assertPluginSlugs("admin", Map.of(fixture.namespaceId(), NamespaceRole.ADMIN), Set.of(),
                "private-plugin", "public-plugin", "team-plugin");
        assertPluginSlugs("other", Map.of(), Set.of("PLUGIN_ADMIN"),
                "private-plugin", "public-plugin", "team-plugin");
    }

    @Test
    void shouldApplyMcpVisibilityAndPublishedRevisionRules() {
        CatalogFixture fixture = createFixture("mcp-team");
        publishMcp(fixture, "public-mcp", "owner", McpVisibility.PUBLIC, false, false);
        publishMcp(fixture, "team-mcp", "owner", McpVisibility.NAMESPACE_ONLY, false, false);
        publishMcp(fixture, "private-mcp", "owner", McpVisibility.PRIVATE, false, false);
        publishMcp(fixture, "hidden-mcp", "owner", McpVisibility.PUBLIC, true, false);
        publishMcp(fixture, "archived-mcp", "owner", McpVisibility.PUBLIC, false, true);
        createDraftLatestMcp(fixture, "draft-mcp", "owner");
        entityManager.flush();
        entityManager.clear();

        assertMcpSlugs("other", Map.of(), Set.of(), "public-mcp");
        assertMcpSlugs("member", Map.of(fixture.namespaceId(), NamespaceRole.MEMBER), Set.of(),
                "public-mcp", "team-mcp");
        assertMcpSlugs("owner", Map.of(), Set.of(), "private-mcp", "public-mcp", "team-mcp");
        assertMcpSlugs("admin", Map.of(fixture.namespaceId(), NamespaceRole.OWNER), Set.of(),
                "private-mcp", "public-mcp", "team-mcp");
        assertMcpSlugs("other", Map.of(), Set.of("MCP_ADMIN"),
                "private-mcp", "public-mcp", "team-mcp");
    }

    @Test
    void shouldExposeOnlyPublishedVisibleMcpConnectionProfiles() throws Exception {
        CatalogFixture fixture = createFixture("mcp-config-team");
        McpServerEntry entry = publishMcp(fixture, "knowledge", "owner", McpVisibility.PUBLIC, false, false);
        entityManager.flush();
        entityManager.createNativeQuery("insert into mcp_connection_profile (revision_id, profile_key, display_name, transport_type, endpoint_template, variables_json, created_at) values (:revision, 'http', '中文知识库', 'STREAMABLE_HTTP', 'https://example.test/mcp', :variables, current_timestamp)")
                .setParameter("revision", entry.getLatestRevisionId())
                .setParameter("variables", "[{\"name\":\"API_KEY\",\"secret\":true,\"default\":\"must-not-leak\",\"required\":true}]")
                .executeUpdate();
        publishMcp(fixture, "private", "owner", McpVisibility.PRIVATE, false, false);
        publishMcp(fixture, "hidden", "owner", McpVisibility.PUBLIC, true, false);
        publishMcp(fixture, "archived", "owner", McpVisibility.PUBLIC, false, true);
        createDraftLatestMcp(fixture, "draft", "owner");
        entityManager.flush();
        entityManager.clear();

        mockMvc.perform(get("/api/v1/mcp-servers/mcp-config-team/knowledge/connection-profiles"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.revision").value(1))
                .andExpect(jsonPath("$.data.profiles[0].transportType").value("STREAMABLE_HTTP"))
                .andExpect(jsonPath("$.data.profiles[0].endpointTemplate").value("https://example.test/mcp"))
                .andExpect(jsonPath("$.data.profiles[0].variables[0].name").value("API_KEY"))
                .andExpect(jsonPath("$.data.profiles[0].variables[0].defaultValue").isEmpty())
                .andExpect(result -> assertThat(result.getResponse().getContentAsString()).doesNotContain("must-not-leak"));
        for (String slug : List.of("private", "hidden", "archived", "draft")) {
            mockMvc.perform(get("/api/v1/mcp-servers/mcp-config-team/" + slug + "/connection-profiles"))
                    .andExpect(status().isNotFound());
        }
    }

    @Test
    void shouldKeepDraftProfilesPrivateAndDisableMalformedPublishedTemplates() throws Exception {
        CatalogFixture fixture = createFixture("mcp-profile-state-team");
        McpServerEntry entry = publishMcp(fixture, "knowledge", "owner", McpVisibility.PUBLIC, false, false);
        entityManager.flush();
        entityManager.createNativeQuery("insert into mcp_connection_profile (revision_id, profile_key, display_name, transport_type, command_template, arguments_json, created_at) values (:revision, 'broken', 'Malformed template', 'STDIO', 'npx', :arguments, current_timestamp)")
                .setParameter("revision", entry.getLatestRevisionId())
                .setParameter("arguments", "[not valid json")
                .executeUpdate();
        McpEntryRevision draft = new McpEntryRevision(entry.getId(), 2, "MANUAL", "owner");
        entityManager.persist(draft);
        entityManager.flush();
        entityManager.createNativeQuery("insert into mcp_connection_profile (revision_id, profile_key, display_name, transport_type, endpoint_template, created_at) values (:revision, 'draft', 'Unpublished draft', 'STREAMABLE_HTTP', 'https://draft.example.test/mcp', current_timestamp)")
                .setParameter("revision", draft.getId())
                .executeUpdate();
        entityManager.clear();

        mockMvc.perform(get("/api/v1/mcp-servers/mcp-profile-state-team/knowledge/connection-profiles"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.revision").value(1))
                .andExpect(jsonPath("$.data.profiles.length()").value(1))
                .andExpect(jsonPath("$.data.profiles[0].configurationAvailable").value(false))
                .andExpect(result -> assertThat(result.getResponse().getContentAsString()).doesNotContain("draft.example.test"));
    }

    @Test
    void shouldListTheLatestPublishedSoftwareReleaseForEachPlatform() throws Exception {
        String owner = "software-owner";
        entityManager.persist(new UserAccount(owner, owner, owner + "@example.test", null));
        var app = new SoftwareApplication("catalog-editor", "Catalog Editor", null, null, null, owner);
        app.publish();
        entityManager.persist(app);

        var older = new SoftwareRelease(app.getId(), "9.8.0", null, owner);
        var newer = new SoftwareRelease(app.getId(), "v2.0 Enterprise", null, owner);
        var withdrawn = new SoftwareRelease(app.getId(), "Withdrawn", null, owner);
        var draft = new SoftwareRelease(app.getId(), "Draft", null, owner);
        for (var release : List.of(older, newer, withdrawn, draft)) {
            entityManager.persist(release);
        }
        var windows = SoftwareTargetOs.WINDOWS;
        var linux = SoftwareTargetOs.LINUX;
        var x64 = SoftwareTargetArch.X86_64;
        var arm64 = SoftwareTargetArch.ARM64;
        persistSoftwarePackage(older, windows, x64, null, 1).publish();
        persistSoftwarePackage(older, linux, x64, "ubuntu", 2).publish();
        persistSoftwarePackage(older, windows, arm64, null, 3).publish();
        persistSoftwarePackage(newer, windows, x64, null, 4).publish();
        persistSoftwarePackage(newer, windows, x64, null, 5).publish();
        persistSoftwarePackage(newer, linux, x64, "debian", 6).publish();
        var withdrawnPackage = persistSoftwarePackage(withdrawn, windows, x64, null, 7);
        withdrawnPackage.publish();
        withdrawnPackage.takeDown();
        persistSoftwarePackage(draft, linux, x64, "ubuntu", 8);
        entityManager.flush();
        entityManager.clear();

        var item = catalogQueryRepository.findSoftware(app.getSlug(), 0, 20, owner).items().getFirst();
        assertThat(item.version()).isEqualTo("v2.0 Enterprise");
        assertThat(item.platformVersions()).containsExactlyInAnyOrder(
                new SoftwarePlatformVersion(windows, x64, null, "v2.0 Enterprise"),
                new SoftwarePlatformVersion(linux, x64, "debian", "v2.0 Enterprise"),
                new SoftwarePlatformVersion(linux, x64, "ubuntu", "9.8.0"),
                new SoftwarePlatformVersion(windows, arm64, null, "9.8.0"));

        var principal = new PlatformPrincipal(owner, owner, null, "", "local", Set.of());
        var session = new UsernamePasswordAuthenticationToken(principal, null, List.of());
        mockMvc.perform(get("/api/v1/catalog/search").param("type", "SOFTWARE").param("q", app.getSlug())
                        .with(authentication(session)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].version").value("v2.0 Enterprise"))
                .andExpect(jsonPath("$.data.items[0].platformVersions.length()").value(4));
        mockMvc.perform(get("/api/v1/catalog/search").param("type", "SOFTWARE").param("q", app.getSlug()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty());
    }

    @Test
    void cliDesignationIsAuditedAndCanBeClearedWithoutUnpublishingTheApp() throws Exception {
        var app = new SoftwareApplication("rtk-oss", "RTK", null, null, null, "owner");
        app.publish();
        app.setGuestAccessEnabled(true, "owner");
        entityManager.persist(app);
        entityManager.flush();
        var admin = new UsernamePasswordAuthenticationToken(
                new PlatformPrincipal("owner", "owner", null, "", "github", Set.of("SOFTWARE_ADMIN")),
                null, List.of(new SimpleGrantedAuthority("ROLE_SOFTWARE_ADMIN")));
        String endpoint = "/api/v1/admin/software/apps/{id}/cli-command";
        mockMvc.perform(put(endpoint, app.getId()).with(authentication(admin)).with(csrf())
                        .contentType("application/json").content("{\"cliCommand\":\"rtk\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.cliCommand").value("rtk"))
                .andExpect(jsonPath("$.data.guestAccessEnabled").value(true));
        entityManager.clear();
        mockMvc.perform(get("/api/v1/software/apps/{slug}", app.getSlug()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.cliCommand").value("rtk"));
        mockMvc.perform(put(endpoint, app.getId()).with(authentication(admin)).with(csrf())
                        .contentType("application/json").content("{\"cliCommand\":null}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.cliCommand").doesNotExist());
        entityManager.clear();
        mockMvc.perform(get("/api/v1/software/apps/{slug}", app.getSlug()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.cliCommand").doesNotExist());
        var auditDetails = entityManager.createQuery("""
                select a.detailJson from AuditLog a where a.action = 'software.app.cli_command.update'
                and a.targetId = :id and a.actorUserId = 'owner' order by a.id
                """, String.class).setParameter("id", app.getId()).getResultList();
        // H2 can return a JSON column as a quoted JSON string.
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var commands = new java.util.ArrayList<com.fasterxml.jackson.databind.JsonNode>();
        for (String detail : auditDetails) {
            var json = mapper.readTree(detail);
            commands.add((json.isTextual() ? mapper.readTree(json.textValue()) : json).required("cliCommand"));
        }
        assertThat(commands).containsExactly(mapper.getNodeFactory().textNode("rtk"), mapper.nullNode());
    }

    @Test
    void softwareIconRequiresAdminAndFollowsGuestVisibilityAndReplacement() throws Exception {
        var app = new SoftwareApplication("icon-example", "Icon Example", null, null, null, "owner");
        app.publish();
        entityManager.persist(app);
        entityManager.flush();
        var admin = new UsernamePasswordAuthenticationToken(
                new PlatformPrincipal("owner", "owner", null, "", "github", Set.of("SOFTWARE_ADMIN")),
                null, List.of(new SimpleGrantedAuthority("ROLE_SOFTWARE_ADMIN")));
        var member = new UsernamePasswordAuthenticationToken(
                new PlatformPrincipal("member", "member", null, "", "github", Set.of("USER")),
                null, List.of(new SimpleGrantedAuthority("ROLE_USER")));
        String endpoint = "/api/v1/admin/software/apps/" + app.getId() + "/icon";
        String image = "/api/v1/software/apps/" + app.getId() + "/icon/";
        var output = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(512, 256, java.awt.image.BufferedImage.TYPE_INT_RGB),
                "jpeg", output);
        byte[] jpeg = output.toByteArray();
        mockMvc.perform(multipart(endpoint).file("file", jpeg).with(authentication(member)).with(csrf()))
                .andExpect(status().isForbidden());
        mockMvc.perform(multipart(endpoint).file("file", jpeg).with(authentication(admin)).with(csrf()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.iconVersion").isNotEmpty());
        String first = app.getIconVersion();
        mockMvc.perform(get(image + first)).andExpect(status().isNotFound());
        app.setGuestAccessEnabled(true, "owner");
        entityManager.flush();
        var response = mockMvc.perform(get(image + first)).andExpect(status().isOk()).andReturn().getResponse();
        assertThat(response.getContentType()).isEqualTo("image/png");
        var decoded = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(response.getContentAsByteArray()));
        assertThat(decoded.getWidth()).isEqualTo(256);
        assertThat(decoded.getHeight()).isEqualTo(128);
        mockMvc.perform(get("/api/v1/software/apps/icon-example")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.iconVersion").value(first))
                .andExpect(jsonPath("$.data.iconObjectKey").doesNotExist());
        mockMvc.perform(get("/api/v1/catalog/search").param("type", "SOFTWARE").param("q", app.getSlug()))
                .andExpect(jsonPath("$.data.items[0].iconVersion").value(first));
        mockMvc.perform(multipart(endpoint).file("file", "<svg/>".getBytes()).with(authentication(admin)).with(csrf()))
                .andExpect(status().isBadRequest());
        assertThat(app.getIconVersion()).isEqualTo(first);
        mockMvc.perform(multipart(endpoint).file("file", response.getContentAsByteArray()).with(authentication(admin)).with(csrf()))
                .andExpect(status().isOk());
        String second = app.getIconVersion();
        assertThat(second).isNotNull().isNotEqualTo(first);
        mockMvc.perform(get(image + first)).andExpect(status().isNotFound());
        mockMvc.perform(delete(endpoint).with(authentication(admin)).with(csrf())).andExpect(status().isOk());
        mockMvc.perform(get(image + second)).andExpect(status().isNotFound());
        assertThat(app.getIconVersion()).isNull();
    }

    @Test
    void guestSearchAndDetailOnlyExposePublishedGuestEnabledApplications() throws Exception {
        var app = new SoftwareApplication("catalog-guest-tool", "Guest Tool", null, "internal/icon", null, "owner");
        given(skillCatalogQuerySource.findSkillsForCatalog(
                org.mockito.ArgumentMatchers.eq(app.getSlug()), anyInt(), anyInt(),
                org.mockito.ArgumentMatchers.isNull(), anyMap()))
                .willReturn(new PageResponse<>(List.of(), 0, 0, 20));
        entityManager.persist(app);
        var release = new SoftwareRelease(app.getId(), "1.0", null, "owner");
        entityManager.persist(release);
        var published = persistSoftwarePackage(release, SoftwareTargetOs.WINDOWS, SoftwareTargetArch.X86_64, null, 1);
        published.confirm("owner");
        published.publish();
        persistSoftwarePackage(release, SoftwareTargetOs.LINUX, SoftwareTargetArch.ARM64, null, 2);
        entityManager.flush();

        app.publish();
        entityManager.flush();
        var search = get("/api/v1/catalog/search").param("q", app.getSlug());
        mockMvc.perform(search).andExpect(status().isOk()).andExpect(jsonPath("$.data.items").isEmpty());
        mockMvc.perform(get("/api/v1/software/apps/{slug}", app.getSlug())).andExpect(status().isNotFound());

        app.setGuestAccessEnabled(true, "owner");
        entityManager.flush();
        mockMvc.perform(search).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].slug").value(app.getSlug()))
                .andExpect(jsonPath("$.data.items[0].visibility").value("PUBLIC"));
        mockMvc.perform(get("/api/v1/software/apps/{slug}", app.getSlug())).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.iconObjectKey").doesNotExist())
                .andExpect(jsonPath("$.data.releases[0].packages.length()").value(1))
                .andExpect(jsonPath("$.data.releases[0].packages[0].confirmedBy").doesNotExist());

        var tokenWithoutSoftwareScope = new UsernamePasswordAuthenticationToken(
                new PlatformPrincipal("owner", "owner", null, "", "api_token", Set.of()), null, List.of());
        mockMvc.perform(get("/api/v1/catalog/search").param("type", "SOFTWARE").param("q", app.getSlug())
                        .with(authentication(tokenWithoutSoftwareScope)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.items").isEmpty());

        app.takeDown();
        entityManager.flush();
        mockMvc.perform(search).andExpect(status().isOk()).andExpect(jsonPath("$.data.items").isEmpty());
        mockMvc.perform(get("/api/v1/software/apps/{slug}", app.getSlug())).andExpect(status().isNotFound());
    }

    @Test
    void shouldMergeAndPageAllCapabilityDomainsByUpdatedTime() {
        CatalogFixture fixture = createFixture("catalog-page-team");
        PluginProject pluginOlder = publishPlugin(
                fixture, "catalog-page-plugin-older", "owner", PluginVisibility.PUBLIC, false, false);
        McpServerEntry mcpOlder = publishMcp(
                fixture, "catalog-page-mcp-older", "owner", McpVisibility.PUBLIC, false, false);
        PluginProject pluginNewer = publishPlugin(
                fixture, "catalog-page-plugin-newer", "owner", PluginVisibility.PUBLIC, false, false);
        McpServerEntry mcpNewest = publishMcp(
                fixture, "catalog-page-mcp-newest", "owner", McpVisibility.PUBLIC, false, false);
        setPluginUpdatedAt(pluginOlder.getId(), "2026-01-01T00:00:00Z");
        setMcpUpdatedAt(mcpOlder.getId(), "2026-01-02T00:00:00Z");
        setPluginUpdatedAt(pluginNewer.getId(), "2026-01-03T00:00:00Z");
        setMcpUpdatedAt(mcpNewest.getId(), "2026-01-04T00:00:00Z");
        entityManager.flush();
        entityManager.clear();
        CapabilityCatalogItem skill = new CapabilityCatalogItem(
                CapabilityType.SKILL, 99L, "skill:@global/catalog-page-skill",
                "global", "catalog-page-skill", "Catalog Page Skill", "Skill summary",
                "PUBLIC", "ACTIVE", "1.0.0", List.of(), 5L,
                Instant.parse("2026-01-03T12:00:00Z"), List.of(), null);
        given(skillCatalogQuerySource.findSkillsForCatalog(
                anyString(), anyInt(), anyInt(), anyString(), anyMap()))
                .willReturn(new PageResponse<>(List.of(skill), 1, 0, 6));

        var firstPage = catalogQueryRepository.findAll(
                "", 0, 3, "other", Map.of(), Set.of());
        var secondPage = catalogQueryRepository.findAll(
                "", 1, 3, "other", Map.of(), Set.of());

        assertThat(firstPage.total()).isEqualTo(5);
        assertThat(firstPage.items()).extracting(item -> item.slug()).containsExactly(
                "catalog-page-mcp-newest", "catalog-page-skill", "catalog-page-plugin-newer");
        assertThat(secondPage.total()).isEqualTo(5);
        assertThat(secondPage.items()).extracting(item -> item.slug()).containsExactly(
                "catalog-page-mcp-older", "catalog-page-plugin-older");
    }

    private SoftwarePackageRevision persistSoftwarePackage(SoftwareRelease release, SoftwareTargetOs os,
                                                           SoftwareTargetArch arch, String distro, int revision) {
        var pkg = new SoftwarePackageRevision(release.getId(), release.getApplicationId(), revision,
                os, arch, distro, null, SoftwarePackageFormat.ZIP, release.getDisplayVersion(), null,
                "editor.zip", "%064x".formatted(revision), 100, "catalog/editor/" + revision, "software-owner");
        entityManager.persist(pkg);
        return pkg;
    }

    private CatalogFixture createFixture(String namespaceSlug) {
        for (String userId : Set.of("owner", "member", "admin", "other")) {
            entityManager.persist(new UserAccount(userId, userId, userId + "@example.test", null));
        }
        Namespace namespace = new Namespace(namespaceSlug, namespaceSlug, "owner");
        entityManager.persist(namespace);
        entityManager.flush();
        return new CatalogFixture(namespace.getId());
    }

    private PluginProject publishPlugin(CatalogFixture fixture, String slug, String ownerId,
                                        PluginVisibility visibility, boolean hidden, boolean archived) {
        PluginProject project = new PluginProject(fixture.namespaceId(), slug, slug, ownerId, visibility);
        entityManager.persist(project);
        entityManager.flush();
        PluginRelease release = new PluginRelease(project.getId(), "1.0.0", ownerId);
        entityManager.persist(release);
        entityManager.flush();
        entityManager.createNativeQuery("update plugin_release set status = 'PUBLISHED', published_at = current_timestamp where id = :id")
                .setParameter("id", release.getId())
                .executeUpdate();
        entityManager.clear();
        project = entityManager.find(PluginProject.class, project.getId());
        release = entityManager.find(PluginRelease.class, release.getId());
        project.pointToPublishedRelease(release);
        if (hidden) project.hide();
        if (archived) project.archive();
        return project;
    }

    private void createDraftLatestPlugin(CatalogFixture fixture, String slug, String ownerId) {
        PluginProject project = new PluginProject(
                fixture.namespaceId(), slug, slug, ownerId, PluginVisibility.PUBLIC);
        entityManager.persist(project);
        entityManager.flush();
        PluginRelease release = new PluginRelease(project.getId(), "0.1.0", ownerId);
        entityManager.persist(release);
        entityManager.flush();
        entityManager.createNativeQuery("update plugin_project set latest_release_id = :releaseId where id = :id")
                .setParameter("releaseId", release.getId())
                .setParameter("id", project.getId())
                .executeUpdate();
    }

    private McpServerEntry publishMcp(CatalogFixture fixture, String slug, String ownerId,
                                      McpVisibility visibility, boolean hidden, boolean archived) {
        McpServerEntry entry = new McpServerEntry(fixture.namespaceId(), slug, slug, ownerId, visibility);
        entityManager.persist(entry);
        entityManager.flush();
        McpEntryRevision revision = new McpEntryRevision(entry.getId(), 1, "MANUAL", ownerId);
        entityManager.persist(revision);
        entityManager.flush();
        entityManager.createNativeQuery("update mcp_entry_revision set status = 'PUBLISHED', published_at = current_timestamp where id = :id")
                .setParameter("id", revision.getId())
                .executeUpdate();
        entityManager.clear();
        entry = entityManager.find(McpServerEntry.class, entry.getId());
        revision = entityManager.find(McpEntryRevision.class, revision.getId());
        entry.pointToPublishedRevision(revision);
        if (hidden) entry.hide();
        if (archived) entry.archive();
        return entry;
    }

    private void createDraftLatestMcp(CatalogFixture fixture, String slug, String ownerId) {
        McpServerEntry entry = new McpServerEntry(
                fixture.namespaceId(), slug, slug, ownerId, McpVisibility.PUBLIC);
        entityManager.persist(entry);
        entityManager.flush();
        McpEntryRevision revision = new McpEntryRevision(entry.getId(), 1, "MANUAL", ownerId);
        entityManager.persist(revision);
        entityManager.flush();
        entityManager.createNativeQuery("update mcp_server_entry set latest_revision_id = :revisionId where id = :id")
                .setParameter("revisionId", revision.getId())
                .setParameter("id", entry.getId())
                .executeUpdate();
    }

    private void assertPluginSlugs(String userId, Map<Long, NamespaceRole> roles,
                                   Set<String> platformRoles, String... expected) {
        assertThat(catalogQueryRepository.findPlugins("", 0, 20, userId, roles, platformRoles).items())
                .extracting(item -> item.slug())
                .containsExactlyInAnyOrder(expected);
    }

    private void assertMcpSlugs(String userId, Map<Long, NamespaceRole> roles,
                                Set<String> platformRoles, String... expected) {
        assertThat(catalogQueryRepository.findMcpServers("", 0, 20, userId, roles, platformRoles).items())
                .extracting(item -> item.slug())
                .containsExactlyInAnyOrder(expected);
    }

    private void setPluginUpdatedAt(Long id, String timestamp) {
        entityManager.createNativeQuery("update plugin_project set updated_at = :timestamp where id = :id")
                .setParameter("timestamp", Timestamp.from(Instant.parse(timestamp)))
                .setParameter("id", id)
                .executeUpdate();
    }

    private void setMcpUpdatedAt(Long id, String timestamp) {
        entityManager.createNativeQuery("update mcp_server_entry set updated_at = :timestamp where id = :id")
                .setParameter("timestamp", Timestamp.from(Instant.parse(timestamp)))
                .setParameter("id", id)
                .executeUpdate();
    }

    private record CatalogFixture(Long namespaceId) {
    }
}
