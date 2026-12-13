package com.iflytek.skillhub.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.iflytek.skillhub.auth.device.DeviceAuthService;
import com.iflytek.skillhub.auth.token.ApiTokenScopes;
import com.iflytek.skillhub.auth.token.ApiTokenService;
import com.iflytek.skillhub.domain.environment.EnvironmentLayer;
import com.iflytek.skillhub.domain.environment.EnvironmentRule;
import com.iflytek.skillhub.domain.organization.MembershipSourceType;
import com.iflytek.skillhub.domain.organization.Organization;
import com.iflytek.skillhub.domain.organization.OrganizationMembership;
import com.iflytek.skillhub.domain.organization.OrganizationMembershipRepository;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBinding;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingRepository;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import com.iflytek.skillhub.domain.user.UserAccount;
import com.iflytek.skillhub.dto.EnvironmentAssignment;
import com.iflytek.skillhub.dto.EnvironmentProfile;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessRequest;
import com.iflytek.skillhub.service.EnvironmentAccessAppService;
import com.iflytek.skillhub.service.EnvironmentProfileAppService;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@Import(EnvironmentLockTestConfiguration.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class EnvironmentProfileIntegrationTest {
    private static final String BASE = "/api/v1/cli/organizations/{orgId}/environment";
    private final String suffix = UUID.randomUUID().toString();
    private final String owner = "env-owner-" + suffix;
    private final String admin = "env-admin-" + suffix;
    private final String user = "env-user-" + suffix;
    private String org;
    @Autowired private MockMvc mvc;
    @Autowired private EnvironmentProfileAppService profiles;
    @Autowired private EnvironmentAccessAppService access;
    @Autowired private OrganizationMembershipRepository memberships;
    @Autowired private OrganizationRoleBindingRepository roles;
    @Autowired private PlatformTransactionManager transactions;
    @Autowired private EntityManager entities;
    @Autowired private ApiTokenService tokens;
    @MockBean private DeviceAuthService deviceAuthService;

    @BeforeEach
    void setup() {
        Instant now = Instant.now().minusSeconds(60);
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            for (String id : List.of(owner, admin, user)) {
                entities.persist(new UserAccount(id, id, id + "@example.com", ""));
            }
            var organization = Organization.create("env-" + suffix, "Test", owner, now);
            entities.persist(organization);
            org = organization.getId();
            for (String id : List.of(owner, admin, user)) {
                var member = OrganizationMembership.provisioned(org, MembershipSourceType.MANUAL,
                        id, id, id + "@example.com", now);
                member.activate(id, now);
                entities.persist(member);
            }
            entities.persist(OrganizationRoleBinding.grant(org, owner, OrganizationRole.ORG_OWNER, owner, now));
            entities.persist(OrganizationRoleBinding.grant(org, admin, OrganizationRole.MEMBER_ADMIN, owner, now));
        });
    }

    private EnvironmentRule rule(String id, String ref, boolean mandatory, boolean approval, boolean denied) {
        return new EnvironmentRule(id, ref, List.of(), null, null, null, null, null, null, null,
                mandatory, approval, denied);
    }

    private void set(EnvironmentLayer layer, String key, EnvironmentRule... rules) {
        profiles.replace(org, layer == EnvironmentLayer.PERSONAL ? user : owner,
                new EnvironmentProfile(layer, key, 0L, List.of(rules)));
    }

    @Test
    void resolvesFiveLevelsAndProtectsMandatoryPackagesAcrossAliases() {
        var assignment = profiles.assign(org, admin,
                new EnvironmentAssignment(user, 0L, "Research", "developer", List.of("atlas")));
        assertThat(assignment.revision()).isEqualTo(1);
        set(EnvironmentLayer.ENTERPRISE, null, rule("engine", "runtime:node@22", true, false, false),
                rule("editor", "software:editor@1", false, false, false));
        set(EnvironmentLayer.DEPARTMENT, "Research", rule("editor", "software:editor@2", false, false, false));
        set(EnvironmentLayer.POSITION, "developer", rule("editor", "software:editor@3", false, false, false));
        set(EnvironmentLayer.PROJECT, "atlas", rule("editor", "software:editor@4", false, false, false));
        assertThat(profiles.resolve(org, user, null).resources().getLast().rule().ref()).isEqualTo("software:editor@3");
        assertThat(profiles.resolve(org, user, "atlas").resources().getLast().rule().ref()).isEqualTo("software:editor@4");
        set(EnvironmentLayer.PERSONAL, null, rule("editor", "software:editor@5", false, false, false),
                rule("engine", "runtime:python", false, false, false),
                rule("alias", "software:node@20", false, false, false));
        var selected = profiles.resolve(org, user, "atlas");
        assertThat(selected.layers()).extracting("layer").containsExactly(EnvironmentLayer.ENTERPRISE,
                EnvironmentLayer.DEPARTMENT, EnvironmentLayer.POSITION, EnvironmentLayer.PROJECT, EnvironmentLayer.PERSONAL);
        assertThat(selected.resources()).extracting(s -> s.rule().ref()).containsExactly("runtime:node@22", "software:editor@5");
        assertThat(selected.resources().getLast().origin().layer()).isEqualTo(EnvironmentLayer.PERSONAL);
        assertThatThrownBy(() -> profiles.resolve(org, user, "unknown")).isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> profiles.resolve("other", user, null)).isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> set(EnvironmentLayer.PERSONAL, null)).isInstanceOf(DomainConflictException.class);
    }

    @Test
    void revocationAndAssignmentChangesInvalidateGrantsAndDisabledMembersCannotResolve() {
        profiles.assign(org, admin, new EnvironmentAssignment(user, 0L, "Data", "reviewer", List.of()));
        set(EnvironmentLayer.ENTERPRISE, null, rule("pkg", "software:editor", false, true, false),
                rule("quarantine", "software:old", false, false, true));
        set(EnvironmentLayer.PERSONAL, null, rule("pkg", "tool:editor", false, false, false),
                rule("alias", "tool:old", false, false, false));
        assertThat(profiles.resolve(org, user, null).resources()).extracting("allowed").containsExactly(false, false);
        var input = new EnvironmentAccessRequest("software:editor", "install", "work", Instant.now().plusSeconds(3600));
        var first = access.request(org, user, input);
        access.decide(org, owner, first.id(), true, "approved");
        assertThat(profiles.resolve(org, user, null).resources()).extracting("allowed").containsExactly(true, false);
        access.revoke(org, owner, first.id(), "revoked");
        assertThat(profiles.resolve(org, user, null).resources().getFirst().allowed()).isFalse();
        var next = access.request(org, user, input);
        access.decide(org, owner, next.id(), true, "approved");
        profiles.assign(org, admin, new EnvironmentAssignment(user, 1L, null, "tester", List.of()));
        var changed = profiles.resolve(org, user, null);
        assertThat(changed.department()).isEqualTo("Data");
        assertThat(changed.position()).isEqualTo("tester");
        assertThat(changed.resources().getFirst().allowed()).isFalse();
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            var member = memberships.findCurrentByOrganizationIdAndUserId(org, user).orElseThrow();
            member.suspend(Instant.now());
            memberships.save(member);
        });
        assertThatThrownBy(() -> profiles.resolve(org, user, null)).isInstanceOf(DomainForbiddenException.class);
    }

    @Test
    void rejectsInvalidDataAndSeparatesOrganizationRoles() {
        assertThatThrownBy(() -> set(EnvironmentLayer.PERSONAL, null, rule("x", "software:x", true, false, false)))
                .isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> set(EnvironmentLayer.ENTERPRISE, null, rule("x", "software:../x", false, false, false)))
                .isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> profiles.profile(org, admin, EnvironmentLayer.ENTERPRISE, null))
                .isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> profiles.assignment(org, owner, user)).isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> profiles.assignment(org, admin, "outsider")).isInstanceOf(DomainForbiddenException.class);
    }

    @Test
    void explicitTokenScopesDoNotReplaceRolesOrRemoveTheLastOwner() throws Exception {
        String scopes = "[\"organization:create\",\"organization:members\",\"organization:roles\"]";
        String bearer = "Bearer " + tokens.createToken(user, "ordinary", scopes).rawToken();
        String prefix = "/api/v1/cli/organizations";
        mvc.perform(post(prefix).header("Authorization", bearer).contentType(MediaType.APPLICATION_JSON)
                .content("""
                        {"slug":"no-permission","displayName":"Invalid","initialOwnerUserId":"%s"}
                        """.formatted(user)))
                .andExpect(status().isForbidden());
        mvc.perform(post(prefix + "/{orgId}/roles", org).header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"userId\":\"" + user + "\",\"role\":\"ORG_OWNER\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(get(prefix + "/{orgId}/members", org).header("Authorization", bearer).param("userId", owner))
                .andExpect(status().isForbidden());
        String manager = "Bearer " + tokens.createToken(owner, "owner", scopes).rawToken();
        var binding = roles.findActiveByOrganizationIdAndUserIdAndRole(org, owner, OrganizationRole.ORG_OWNER).orElseThrow();
        mvc.perform(post(prefix + "/{orgId}/roles", org).header("Authorization", manager)
                .contentType(MediaType.APPLICATION_JSON).content("{\"bindingId\":\"" + binding.getId() + "\"}"))
                .andExpect(status().isConflict());
        assertThat(roles.countActiveByOrganizationIdAndRole(org, OrganizationRole.ORG_OWNER)).isOne();
    }

    @Test
    void realDeviceTokenCanSetOnlyPersonalProfileAndReadItsOwnEnvironment() throws Exception {
        String bearer = "Bearer " + tokens.createToken(user, "test", ApiTokenScopes.DEVICE_SCOPE_JSON).rawToken();
        String input = """
                {"layer":"PERSONAL","revision":0,"resources":[{"id":"one","ref":"software:one"}]}
                """;
        mvc.perform(put(BASE + "/personal", org).header("Authorization", bearer)
                .contentType(MediaType.APPLICATION_JSON).content(input))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.revision").value(1));
        mvc.perform(get(BASE + "/resolve", org).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.resources[0].source").value("software:one"))
                .andExpect(jsonPath("$.data.identity.userId").value(user));
        String elevated = input.replace("PERSONAL", "ENTERPRISE");
        for (String route : List.of("/profile", "/personal")) {
            mvc.perform(put(BASE + route, org).header("Authorization", bearer)
                    .contentType(MediaType.APPLICATION_JSON).content(elevated))
                    .andExpect(status().isForbidden());
        }
    }
}
