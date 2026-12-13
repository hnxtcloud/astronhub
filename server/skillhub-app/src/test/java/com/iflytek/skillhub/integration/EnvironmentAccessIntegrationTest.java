package com.iflytek.skillhub.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.iflytek.skillhub.auth.device.DeviceAuthService;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.domain.audit.AuditLogRepository;
import com.iflytek.skillhub.domain.environment.EnvironmentAccess.Status;
import com.iflytek.skillhub.domain.organization.MembershipSourceType;
import com.iflytek.skillhub.domain.organization.Organization;
import com.iflytek.skillhub.domain.organization.OrganizationMembership;
import com.iflytek.skillhub.domain.organization.OrganizationMembershipRepository;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBinding;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.domain.user.UserAccount;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessDelegation;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessRequest;
import com.iflytek.skillhub.dto.cli.EnvironmentAccessView;
import com.iflytek.skillhub.service.EnvironmentAccessAppService;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest
@Import(EnvironmentLockTestConfiguration.class)
@AutoConfigureMockMvc
@ActiveProfiles("test")
class EnvironmentAccessIntegrationTest {

    private static final String COORDINATE = "plugin:@ops/compiler";
    private static final String PATH = "/api/v1/cli/organizations/{orgId}/access";
    private final String suffix = UUID.randomUUID().toString();
    private final String alice = "alice-" + suffix;
    private final String bob = "bob-" + suffix;
    private final String owner = "owner-" + suffix;
    private final String reviewer = "reviewer-" + suffix;
    private final Instant end = Instant.now().plusSeconds(3600);

    @Autowired private EnvironmentAccessAppService service;
    @Autowired private OrganizationMembershipRepository memberships;
    @Autowired private PlatformTransactionManager transactions;
    @Autowired private EntityManager entities;
    @Autowired private AuditLogRepository audits;
    @Autowired private MockMvc mvc;
    @MockBean private DeviceAuthService deviceAuthService;
    private String org;
    private String other;

    @BeforeEach
    void createMembers() {
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            for (String user : List.of(alice, bob, owner, reviewer)) {
                entities.persist(new UserAccount(user, user, user + "@example.com", ""));
            }
            org = createOrganization("alpha-", List.of(alice, bob, owner, reviewer));
            other = createOrganization("beta-", List.of(owner));
        });
    }

    @Test
    void enforcesTenantAndPrincipalsAtHttpBoundary() throws Exception {
        mvc.perform(post(PATH + "/requests", org).with(authentication(auth(alice))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"coordinate":"plugin:@ops/compiler","operation":"install",
                                 "reason":"build project","expiresAt":"%s"}
                                """.formatted(end)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.userId").value(alice))
                .andExpect(jsonPath("$.data.status").value("PENDING"));

        var page = service.list(org, owner, "pending", 0, 20);
        assertThat(page.total()).isEqualTo(1);
        String id = page.items().getFirst().id();
        mvc.perform(get(PATH + "/requests/{id}", org, id).with(authentication(auth(bob))))
                .andExpect(status().isForbidden());
        mvc.perform(post(PATH + "/requests/{id}/approve", org, id)
                        .with(authentication(auth(bob))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"ok\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(get(PATH + "/check", org).with(authentication(auth(alice)))
                        .param("coordinate", COORDINATE).param("operation", "install"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.allowed").value(false));

        assertThatThrownBy(() -> service.decide(other, owner, id, true, "ok"))
                .isInstanceOf(DomainNotFoundException.class);
        assertThatThrownBy(() -> service.list(org, bob, "all", 0, 20))
                .isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> service.request(other, bob, request()))
                .isInstanceOf(DomainForbiddenException.class);
        var own = service.request(org, owner, request());
        assertThatThrownBy(() -> service.decide(org, owner, own.id(), true, "ok"))
                .isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> service.request(org, alice, request()))
                .isInstanceOf(DomainConflictException.class);
    }

    @Test
    void revocationInvalidatesOriginalAndDelegationAndWritesTenantAudit() {
        var approved = approve();
        assertThat(service.canUse(org, alice, COORDINATE, "install")).isTrue();
        assertThat(service.canUse(org, alice, COORDINATE, "publish")).isFalse();
        assertThat(service.canUse(org, alice, "plugin:@other/compiler", "install")).isFalse();
        assertThatThrownBy(() -> service.revoke(org, bob, approved.id(), "stop"))
                .isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> service.delegate(org, bob, approved.id(), delegation()))
                .isInstanceOf(DomainForbiddenException.class);
        var delegated = service.delegate(org, alice, approved.id(), delegation());
        assertThat(service.canUse(org, bob, COORDINATE, "install")).isTrue();
        assertThat(service.list(org, bob, "mine", 0, 20).items())
                .extracting(EnvironmentAccessView::id).containsExactly(delegated.id());
        service.revoke(org, owner, approved.id(), "retired");
        assertThat(service.canUse(org, alice, COORDINATE, "install")).isFalse();
        assertThat(service.canUse(org, bob, COORDINATE, "install")).isFalse();
        assertThat(service.status(org, bob, delegated.id()).status()).isEqualTo(Status.REVOKED);
        assertThat(audits.search(owner, "ENVIRONMENT_ACCESS_REVOKED", PageRequest.of(0, 10)))
                .singleElement().satisfies(log -> {
                    assertThat(log.getOrganizationId()).isEqualTo(org);
                    assertThat(log.getTargetRef()).isEqualTo(approved.id());
                    assertThat(log.getDetailJson()).contains("revokedDelegations", COORDINATE);
                });
    }

    @Test
    void suspendedAndReactivatedDelegatorCannotRestoreOldGrants() {
        var approved = approve();
        var delegated = service.delegate(org, alice, approved.id(), delegation());
        new TransactionTemplate(transactions).executeWithoutResult(tx -> {
            var member = memberships.findCurrentByOrganizationIdAndUserId(org, alice).orElseThrow();
            member.suspend(Instant.now());
            member.activate(alice, Instant.now().plusSeconds(1));
            memberships.save(member);
        });
        assertThat(service.canUse(org, alice, COORDINATE, "install")).isFalse();
        assertThat(service.canUse(org, bob, COORDINATE, "install")).isFalse();
        assertThat(service.status(org, bob, delegated.id()).status()).isEqualTo(Status.INVALIDATED);
        var replacement = service.request(org, alice, request());
        assertThat(replacement.status()).isEqualTo(Status.PENDING);
        assertThat(service.canUse(org, alice, COORDINATE, "install")).isFalse();
        service.decide(org, owner, replacement.id(), true, "reviewed again");
        assertThat(service.canUse(org, alice, COORDINATE, "install")).isTrue();
        assertThat(service.canUse(org, bob, COORDINATE, "install")).isFalse();
    }

    @Test
    void concurrentDecisionsHaveOneWinnerAndOneConflict() throws Exception {
        String id = service.request(org, alice, request()).id();
        var start = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var first = executor.submit(() -> decide(start, id, owner, true));
            var second = executor.submit(() -> decide(start, id, reviewer, false));
            start.countDown();
            assertThat(List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder("success", "conflict");
            var finalState = service.status(org, alice, id);
            assertThat(finalState.status()).isIn(Status.APPROVED, Status.REJECTED);
            assertThat(service.canUse(org, alice, COORDINATE, "install"))
                    .isEqualTo(finalState.status() == Status.APPROVED);
        } finally {
            executor.shutdownNow();
        }
    }

    private String decide(CountDownLatch start, String id, String actor, boolean approve)
            throws InterruptedException {
        start.await();
        try {
            service.decide(org, actor, id, approve, "reviewed");
            return "success";
        } catch (DomainConflictException conflict) {
            return "conflict";
        }
    }

    private EnvironmentAccessView approve() {
        String id = service.request(org, alice, request()).id();
        return service.decide(org, owner, id, true, "ok");
    }

    private EnvironmentAccessRequest request() {
        return new EnvironmentAccessRequest(COORDINATE, "install", "build", end);
    }

    private EnvironmentAccessDelegation delegation() {
        return new EnvironmentAccessDelegation(bob, "coverage", end.minusSeconds(60));
    }

    private String createOrganization(String prefix, List<String> users) {
        Instant now = Instant.now().minusSeconds(30);
        var tenant = Organization.create(prefix + suffix, "Test", owner, now);
        entities.persist(tenant);
        for (String user : users) {
            var member = OrganizationMembership.provisioned(tenant.getId(), MembershipSourceType.MANUAL,
                    user, user, user + "@example.com", now);
            member.activate(user, now);
            entities.persist(member);
            if (user.equals(owner) || user.equals(reviewer)) {
                entities.persist(OrganizationRoleBinding.grant(tenant.getId(), user,
                        OrganizationRole.ORG_OWNER, owner, now));
            }
        }
        return tenant.getId();
    }

    private UsernamePasswordAuthenticationToken auth(String user) {
        var principal = new PlatformPrincipal(user, user, user + "@example.com", "", "github", Set.of());
        return new UsernamePasswordAuthenticationToken(principal, null, List.of());
    }
}
