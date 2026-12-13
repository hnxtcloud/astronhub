package com.iflytek.skillhub.domain.environment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.iflytek.skillhub.domain.environment.EnvironmentAccess.Status;
import com.iflytek.skillhub.domain.organization.OrganizationAccessSnapshot;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import java.time.Instant;
import org.junit.jupiter.api.Test;

class EnvironmentAccessTest {

    private static final Instant NOW = Instant.parse("2030-01-01T00:00:00Z");
    private static final Instant END = NOW.plusSeconds(3600);
    private static final OrganizationAccessSnapshot ALICE = member("a", "alice");
    private static final OrganizationAccessSnapshot BOB = member("a", "bob");

    @Test
    void limitsApprovalsToExactCanonicalResourcesAndOperations() {
        for (String valid : new String[]{"skill:@global/ss", "mcp:@qa/ci", "plugin:@qa/lint", "software:node"}) {
            assertThat(EnvironmentAccess.validScope(valid, "install")).isTrue();
            assertThat(EnvironmentAccess.validScope(valid, "publish")).isFalse();
        }
        for (String invalid : new String[]{"skill:test", "software:*", "software:@foo/node", "skill:@ops/ci@1",
                "plugin:@team/a/../b", "skill:@foo/foo.", "mcp:@foo/CI", "software:node\n"}) {
            assertThat(EnvironmentAccess.validScope(invalid, "install")).isFalse();
        }
        assertThatThrownBy(() -> EnvironmentAccess.request(ALICE, "software:node", "install", "test", NOW, NOW))
                .isInstanceOf(DomainBadRequestException.class);
    }

    @Test
    void rejectsSelfApprovalAndStaleMembershipAndKeepsFinalDecision() {
        var entry = request();
        assertThatThrownBy(() -> entry.decide("alice", true, "reviewed", ALICE, NOW))
                .isInstanceOf(DomainForbiddenException.class);
        assertThatThrownBy(() -> entry.decide("owner", true, "reviewed", member("b", "alice"), NOW))
                .isInstanceOf(DomainConflictException.class);
        assertThatThrownBy(() -> entry.decide("owner", true, "reviewed",
                new OrganizationAccessSnapshot("a", "alice-id", "alice", 0, 2), NOW))
                .isInstanceOf(DomainConflictException.class);
        entry.decide("owner", false, "rejected", ALICE, NOW);
        assertThatThrownBy(() -> entry.decide("owner", true, "reviewed", ALICE, NOW))
                .isInstanceOf(DomainConflictException.class);
        assertThat(entry.statusAt(END)).isEqualTo(Status.REJECTED);
    }

    @Test
    void delegationCannotBroadenAuthorityOrCircumventSelfReview() {
        var entry = request();
        entry.decide("owner", true, "reviewed", ALICE, NOW);
        assertThatThrownBy(() -> entry.delegate(ALICE, BOB, END.plusSeconds(1), "handover", NOW))
                .isInstanceOf(DomainBadRequestException.class);
        for (var forbidden : new OrganizationAccessSnapshot[]{ALICE, member("b", "bob"), member("a", "owner")}) {
            assertThatThrownBy(() -> entry.delegate(ALICE, forbidden, END, "handover", NOW))
                    .isInstanceOf(DomainForbiddenException.class);
        }
        var child = entry.delegate(ALICE, BOB, END.minusSeconds(60), "handover", NOW);
        assertThatThrownBy(() -> child.delegate(BOB, member("a", "chris"), END, "handover", NOW))
                .isInstanceOf(DomainForbiddenException.class);
        assertThat(child.getCoordinate()).isEqualTo(entry.getCoordinate());
        assertThat(child.getOperation()).isEqualTo(entry.getOperation());
        assertThat(child.coveredBy(entry, ALICE, NOW)).isTrue();
        assertThat(child.coveredBy(entry, member("b", "alice"), NOW)).isFalse();
        assertThat(child.statusAt(END.minusSeconds(60))).isEqualTo(Status.EXPIRED);
        assertThat(entry.statusAt(END)).isEqualTo(Status.EXPIRED);
        entry.revoke("owner", "no longer needed", NOW);
        assertThat(child.coveredBy(entry, ALICE, NOW)).isFalse();
    }

    private static EnvironmentAccess request() {
        return EnvironmentAccess.request(ALICE, "software:node", "install", "test", END, NOW);
    }

    private static OrganizationAccessSnapshot member(String org, String user) {
        return new OrganizationAccessSnapshot(org, user + "-id", user, 0, 1);
    }
}
