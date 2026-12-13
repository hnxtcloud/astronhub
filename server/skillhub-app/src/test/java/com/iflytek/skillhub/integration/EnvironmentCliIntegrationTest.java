package com.iflytek.skillhub.integration;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.TestRedisConfig;
import com.iflytek.skillhub.auth.entity.Role;
import com.iflytek.skillhub.auth.entity.UserRoleBinding;
import com.iflytek.skillhub.auth.repository.RoleRepository;
import com.iflytek.skillhub.auth.token.ApiTokenScopes;
import com.iflytek.skillhub.auth.token.ApiTokenService;
import com.iflytek.skillhub.domain.user.UserAccount;
import jakarta.persistence.EntityManager;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Exercises the distributed Node entry against real HTTP, device scopes and persisted policy. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {"server.address=127.0.0.1", "skillhub.builtin-skills.enabled=false"})
@ActiveProfiles("test")
@Import({TestRedisConfig.class, EnvironmentLockTestConfiguration.class})
@EnabledIfEnvironmentVariable(named = "ASTRONHUB_TEST_ENTRY", matches = ".+")
class EnvironmentCliIntegrationTest {
    @LocalServerPort private int port;
    @Autowired private ObjectMapper json;
    @Autowired private PlatformTransactionManager transactions;
    @Autowired private EntityManager entities;
    @Autowired private ApiTokenService tokens;
    @Autowired private RoleRepository roles;
    @TempDir private Path root;

    @Test
    void connectsPackagedCliToOrganizationApisAndRechecksGrants() throws Exception {
        String suffix = UUID.randomUUID().toString();
        String owner = "owner-" + suffix;
        String user = "employee-" + suffix;
        String creator = "creator-" + suffix;
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            for (String id : List.of(creator, owner, user)) {
                entities.persist(new UserAccount(id, id, id + "@example.com", ""));
            }
            Role superAdmin = roles.findByCode("SUPER_ADMIN").orElseGet(() -> {
                Role testRole = new Role();
                ReflectionTestUtils.setField(testRole, "code", "SUPER_ADMIN");
                ReflectionTestUtils.setField(testRole, "name", "Admin");
                return roles.save(testRole);
            });
            entities.persist(new UserRoleBinding(creator, superAdmin));
        });
        String create = tokens.createToken(creator, "creator", "[\"organization:create\"]").rawToken();
        String org = run(create, "org", "create", "--slug", "cli-" + suffix,
                "--name", "CLI", "--user", owner, "--yes").at("/data/id").asText();
        assertThat(org).isNotBlank();
        String manager = tokens.createToken(owner, "membership",
                "[\"organization:roles\",\"organization:members\"]").rawToken();
        var granted = run(manager, "org", "grant", "--org", org, "--role", "MEMBER_ADMIN", "--user", owner, "--yes");
        String bindingId = granted.at("/data/bindingId").asText();
        assertThat(run(manager, "org", "roles", "--org", org, "--user", owner).path("data").size()).isEqualTo(2);
        String membership = run(manager, "org", "add", "--org", org, "--user", user, "--yes")
                .at("/data/membershipId").asText();
        assertThat(run(manager, "org", "member", "--org", org, "--user", user)
                .at("/data/membershipId").asText()).isEqualTo(membership);
        String admin = tokens.createToken(owner, "admin",
                "[\"environment:read\",\"environment:use\",\"environment:manage\"]").rawToken();
        String device = tokens.createToken(user, "member", ApiTokenScopes.DEVICE_SCOPE_JSON).rawToken();
        assertThat(run(device, "env", "list").at("/items/0/id").asText()).isEqualTo(org);
        Files.writeString(root.resolve("mapping.json"), """
                {"userId":"%s","revision":0,"department":"Research","position":"dev","projects":["atlas"]}
                """.formatted(user));
        run(admin, "env", "assign", "--org", org, "--file", "mapping.json", "--yes");
        run(device, "init", "--project", "--org", org, "--project-key", "atlas");
        assertThat(run(device, "setup", "--yes").at("/feedback/recorded").asBoolean()).isTrue();
        assertThat(run(device, "doctor", "--project").path("ready").asBoolean()).isTrue();
        run(admin, "feedback", "summary", org);
        Files.writeString(root.resolve("profile.json"), """
                {"layer":"POSITION","key":"dev","revision":0,
                 "resources":[{"id":"sdk","ref":"software:sdk","mandatory":true,"approvalRequired":true}]}
                """);
        run(admin, "env", "set", "--org", org, "--file", "profile.json", "--yes");
        assertThat(resolve(device, org)).isFalse();
        var request = run(device, "access", "request", "software:sdk", "--org", org, "--reason", "build",
                "--expires-at", Instant.now().plusSeconds(3600).truncatedTo(ChronoUnit.SECONDS).toString(), "--yes");
        String id = request.path("id").asText();
        assertThat(request.path("status").asText()).isEqualTo("PENDING");
        run(admin, "access", "approve", id, "--org", org, "--reason", "reviewed", "--yes");
        assertThat(resolve(device, org)).isTrue();
        run(admin, "access", "revoke", id, "--org", org, "--reason", "end", "--yes");
        assertThat(resolve(device, org)).isFalse();
        assertThat(run(device, "access", "status", id, "--org", org).path("status").asText()).isEqualTo("REVOKED");
        assertThat(run(manager, "org", "suspend", "--org", org, "--membership", membership, "--yes")
                .at("/data/status").asText()).isEqualTo("SUSPENDED");
        assertThat(run(manager, "org", "reactivate", "--org", org, "--membership", membership, "--yes")
                .at("/data/status").asText()).isEqualTo("ACTIVE");
        assertThat(run(manager, "org", "revoke-role", "--org", org, "--binding", bindingId, "--yes")
                .at("/data/status").asText()).isEqualTo("REVOKED");
    }

    private boolean resolve(String token, String org) throws Exception {
        var response = run(token, "env", "resolve", "--org", org, "--project-key", "atlas");
        assertThat(response.at("/resources/0/source").asText()).isEqualTo("software:sdk");
        return response.at("/resources/0/allowed").booleanValue();
    }

    private JsonNode run(String token, String... arguments) throws Exception {
        List<String> args = new ArrayList<>(List.of("node", System.getenv("ASTRONHUB_TEST_ENTRY")));
        args.addAll(List.of(arguments));
        args.add("--json");
        ProcessBuilder builder = new ProcessBuilder(args).directory(root.toFile()).redirectErrorStream(true);
        var env = builder.environment();
        env.keySet().removeIf(k -> k.startsWith("ASTRONHUB_") || k.startsWith("SKILLHUB_")
                || k.startsWith("SPRING_") || k.startsWith("POSTGRES_"));
        env.put("ASTRONHUB_HOME", root.resolve(".astronhub").toString());
        env.put("HOME", root.toString());
        env.put("USERPROFILE", root.toString());
        env.put("ASTRONHUB_TOKEN", token);
        env.put("ASTRONHUB_SKILL_REGISTRY", "http://127.0.0.1:" + port);
        Process process = builder.start();
        try {
            assertThat(process.waitFor(40, TimeUnit.SECONDS)).isTrue();
            String output = new String(process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            assertThat(output.contains(token)).isFalse();
            assertThat(process.exitValue()).as("%s: %s", arguments[0], output).isZero();
            return json.readTree(output);
        } finally {
            if (process.isAlive()) {
                process.destroyForcibly();
            }
        }
    }
}
