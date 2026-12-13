package com.iflytek.skillhub.integration;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.iflytek.skillhub.auth.device.DeviceAuthService;
import com.iflytek.skillhub.auth.rbac.PlatformPrincipal;
import com.iflytek.skillhub.domain.organization.MembershipSourceType;
import com.iflytek.skillhub.domain.organization.Organization;
import com.iflytek.skillhub.domain.organization.OrganizationMembership;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBinding;
import com.iflytek.skillhub.domain.user.UserAccount;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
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
class EnvironmentFeedbackIntegrationTest {

    private static final String PATH = "/api/v1/cli/organizations/{orgId}/feedback";
    @Autowired private MockMvc mvc;
    @Autowired private PlatformTransactionManager transactions;
    @Autowired private EntityManager entities;
    @MockBean private DeviceAuthService deviceAuthService;

    @Test
    void verifiedReceiptSurvivesReloadAndOnlyTheOwnerCanManageCosts() throws Exception {
        var suffix = UUID.randomUUID().toString();
        String owner = "owner-" + suffix;
        String operator = "member-" + suffix;
        String org = new TransactionTemplate(transactions).execute(tx -> {
            var now = Instant.now().minusSeconds(30);
            var tenant = Organization.create("test-" + suffix, "Test", owner, now);
            for (String user : List.of(owner, operator)) {
                entities.persist(new UserAccount(user, user, user + "@example.com", ""));
            }
            entities.persist(tenant);
            for (String user : List.of(owner, operator)) {
                var member = OrganizationMembership.provisioned(tenant.getId(), MembershipSourceType.MANUAL,
                        user, user, user + "@example.com", now);
                member.activate(user, now);
                entities.persist(member);
            }
            entities.persist(OrganizationRoleBinding.grant(tenant.getId(), owner, OrganizationRole.ORG_OWNER, owner, now));
            return tenant.getId();
        });
        var report = """
                {"reportId":"%s","deploymentId":"%s","action":"setup","entries":[
                  {"id":"node","coordinate":"runtime:node","version":"22","needs":[],"source":"software:nodejs","applied":true},
                  {"id":"build","coordinate":"skill:@dev/build","version":"1","needs":["node"],"applied":true}
                ]}
                """.formatted(UUID.randomUUID(), UUID.randomUUID());
        mvc.perform(post(PATH + "/reports", "foreign-org").with(authentication(auth(operator))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(report))
                .andExpect(status().isForbidden());
        for (boolean replayed : List.of(false, true)) {
            mvc.perform(post(PATH + "/reports", org).with(authentication(auth(operator))).with(csrf())
                            .contentType(MediaType.APPLICATION_JSON).content(report))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.replayed").value(replayed));
        }
        var budget = """
                {"coordinate":"software:nodejs","license":"internal","seats":0,"costCenter":"dev",
                 "currency":"CNY","unitCostMinor":400,"revision":0}
                """;
        mvc.perform(put(PATH + "/budgets", org).with(authentication(auth(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(budget + " ".repeat(4096)))
                .andExpect(status().isPayloadTooLarge());
        mvc.perform(put(PATH + "/budgets", org).with(authentication(auth(operator))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(budget))
                .andExpect(status().isForbidden());
        mvc.perform(put(PATH + "/budgets", org).with(authentication(auth(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(budget))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.revision").value(1));
        mvc.perform(put(PATH + "/budgets", org).with(authentication(auth(owner))).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(budget))
                .andExpect(status().isConflict());
        mvc.perform(get(PATH + "/summary", org).with(authentication(auth(operator))))
                .andExpect(status().isForbidden());
        mvc.perform(get(PATH + "/summary", org).with(authentication(auth(owner))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.attempts").value(1))
                .andExpect(jsonPath("$.data.truncated").value(false))
                .andExpect(jsonPath("$.data.allowances[0].occupied").value(1))
                .andExpect(jsonPath("$.data.allowances[0].excess").value(1))
                .andExpect(jsonPath("$.data.allowances[0].estimatedCostMinor").value(400));
        mvc.perform(get(PATH + "/impact", org).param("coordinate", "software:nodejs")
                        .with(authentication(auth(owner))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.direct[0]").value("runtime:node"))
                .andExpect(jsonPath("$.data.transitive[0]").value("skill:@dev/build"));
    }

    private UsernamePasswordAuthenticationToken auth(String user) {
        var principal = new PlatformPrincipal(user, user, user + "@example.com", "", "github", Set.of());
        return new UsernamePasswordAuthenticationToken(principal, null, List.of());
    }
}
