package com.iflytek.skillhub.domain.feedback.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.iflytek.skillhub.domain.feedback.DeploymentReport;
import com.iflytek.skillhub.domain.feedback.DeploymentReport.Entry;
import com.iflytek.skillhub.domain.feedback.EnvironmentFeedbackRepository;
import com.iflytek.skillhub.domain.feedback.ResourceBudget;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

class EnvironmentFeedbackServiceTest {

    private static final Instant NOW = Instant.parse("2026-03-01T12:00:00Z");
    private static final Instant SINCE = NOW.minus(Duration.ofDays(30));
    private static final String DEPLOYMENT = UUID.randomUUID().toString();
    private static final String RUNTIME = "runtime:node";
    private static final String SKILL = "skill:@dev/build";
    private static final String PLUGIN = "plugin:@dev/lint";
    private static final Entry NODE = new Entry("node", RUNTIME, "22", List.of(), "software:nodejs", true, null);
    private static final Entry BUILD = new Entry("build", SKILL, "2.0", List.of("node"), null, false, null);
    private static final Entry LINT = new Entry("lint", PLUGIN, "1.0", List.of("build"), null, true, null);

    private final EnvironmentFeedbackRepository repository = mock(EnvironmentFeedbackRepository.class);
    private final EnvironmentFeedbackService service = new EnvironmentFeedbackService(
            repository, Clock.fixed(NOW, ZoneOffset.UTC));

    @Test
    void failureAndUseDoNotReplaceLastVerifiedVersionsOrConsumeExtraSeats() {
        var failure = new Entry("node", RUNTIME, "25", List.of(), null, false, DeploymentReport.Failure.INSTALL);
        var previous = new Entry("node", RUNTIME, "19", List.of(), null, true, null);
        var usage = new Entry("node", RUNTIME, "22", List.of(), null, false, null);
        var budget = new ResourceBudget("org", "software:nodejs");
        budget.replace(new ResourceBudget.Terms("software:nodejs", "internal", 1, "dev", "CNY", 700, 0));
        when(repository.budgets("org", EnvironmentFeedbackService.MAX_BUDGETS + 1)).thenReturn(List.of(budget));
        when(repository.recent("org", SINCE)).thenReturn(Stream.of(
                report("m1", "use", usage), report("m1", "sync", failure), report("m1", "repair", NODE, BUILD),
                report("m1", "setup", previous), report("m2", "setup", NODE)));
        var summary = service.summary("org");
        assertThat(summary.since()).isEqualTo(SINCE);
        assertThat(summary.truncated()).isFalse();
        assertThat(summary.attempts()).isEqualTo(4);
        assertThat(summary.failedAttempts()).isEqualTo(1);
        assertThat(summary.uses()).containsEntry(RUNTIME, 1L);
        assertThat(summary.applied()).containsEntry(RUNTIME, 3L);
        assertThat(summary.failures().get(RUNTIME).get("25")).containsEntry("INSTALL", 1L);
        assertThat(summary.deployments()).isEqualTo(2);
        assertThat(summary.versions().get(RUNTIME)).isEqualTo(Map.of("22", 2));
        assertThat(summary.dependencies().get(SKILL)).containsExactly(RUNTIME);
        assertThat(summary.dependencies().get(RUNTIME)).containsExactly("software:nodejs");
        var allowance = summary.allowances().getFirst();
        assertThat(allowance.occupied()).isEqualTo(2);
        assertThat(allowance.excess()).isEqualTo(1);
        assertThat(allowance.estimatedCostMinor()).isEqualTo(1400);
    }

    @Test
    void emptyVerifiedSnapshotClearsDeploymentAndRepeatedResourceCountsOnlyOnceForSeatLimit() {
        var budget = new ResourceBudget("org", SKILL);
        budget.replace(new ResourceBudget.Terms(SKILL, "internal", 1, "dev", "CNY", 700, 0));
        var secondTarget = new Entry("another", SKILL, "2.0", List.of(), null, false, null);
        when(repository.budgets("org", EnvironmentFeedbackService.MAX_BUDGETS + 1)).thenReturn(List.of(budget));
        when(repository.recent("org", SINCE)).thenReturn(Stream.of(report("m1", "sync"),
                report("m1", "setup", NODE), report("m2", "setup", NODE, BUILD, secondTarget)));
        var summary = service.summary("org");
        assertThat(summary.deployments()).isEqualTo(1);
        assertThat(summary.versions().get(SKILL)).containsEntry("2.0", 2);
        assertThat(summary.allowances().getFirst().occupied()).isEqualTo(1);
    }

    @Test
    void marksTruncatedTotalsAndStopsAtWholeReceipts() {
        var repeated = report("m1", "setup", NODE, BUILD, LINT);
        int max = EnvironmentFeedbackService.MAX_RESOURCES / 3;
        when(repository.recent("org", SINCE)).thenReturn(Stream.generate(() -> repeated).limit(max + 1L));
        var result = service.summary("org");
        assertThat(result.truncated()).isTrue();
        assertThat(result.attempts()).isEqualTo(max);
        assertThat(result.applied()).containsEntry(PLUGIN, (long) max);
    }

    @Test
    void transitiveImpactFollowsResourceIdsWithinEachSnapshotOnly() {
        var independent = new Entry("build", SKILL, "3.0", List.of(), null, false, null);
        var unrelated = new Entry("shared", "mcp:@dev/shared", "1.0", List.of("build"), null, false, null);
        when(repository.recent("org", SINCE)).thenReturn(Stream.of(
                report("m1", "setup", NODE, BUILD, LINT), report("m2", "setup", independent, unrelated)));
        var result = service.impact("org", "software:nodejs");
        assertThat(result.deployments()).isEqualTo(1);
        assertThat(result.direct()).containsExactly(RUNTIME);
        assertThat(result.transitive()).containsExactlyInAnyOrder(PLUGIN, SKILL);
        assertThat(result.impactedVersions().get(SKILL)).containsExactly("2.0");
    }

    @Test
    void invalidGraphCoordinatesAndUnsupportedEventShapesAreRejected() {
        var badCoordinate = new Entry("build", "skill:@dev/build@2", "2", List.of(), null, false, null);
        var badFailure = new Entry("a", SKILL, "2", List.of(), null, false, DeploymentReport.Failure.VERIFY);
        var otherFailure = new Entry("b", SKILL, "2", List.of(), null, false, DeploymentReport.Failure.POLICY);
        assertThatThrownBy(() -> report("m1", "setup", BUILD, NODE)).isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> report("m1", "setup", NODE, NODE)).isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> report("m1", "setup", badCoordinate)).isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> report("m1", "setup", badFailure, otherFailure))
                .isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> report("m1", "use", NODE)).isInstanceOf(DomainBadRequestException.class);
        assertThatThrownBy(() -> report("m1", "use")).isInstanceOf(DomainBadRequestException.class);
    }

    @Test
    void budgetsRequireMatchingRevisionAndNonNegativeTerms() {
        var budget = new ResourceBudget("org", RUNTIME);
        assertThatThrownBy(() -> budget.replace(new ResourceBudget.Terms(RUNTIME, "dev", 1, "cc", "CNY", 0, 2)))
                .isInstanceOf(DomainConflictException.class);
        assertThatThrownBy(() -> budget.replace(new ResourceBudget.Terms(RUNTIME, "dev", -1, "cc", "CNY", 0, 0)))
                .isInstanceOf(DomainBadRequestException.class);
    }

    private static DeploymentReport report(String membership, String action, Entry... entries) {
        return new DeploymentReport("org", membership, UUID.randomUUID().toString(), DEPLOYMENT, action,
                List.of(entries), NOW);
    }
}
