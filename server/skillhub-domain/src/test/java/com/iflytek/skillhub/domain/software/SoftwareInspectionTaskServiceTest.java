package com.iflytek.skillhub.domain.software;
import com.iflytek.skillhub.domain.software.service.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import java.lang.reflect.Field;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;

/**
 * Rules of the persistent inspection task lifecycle: claim/lease/attempt-token
 * semantics, terminal versus manual-fill outcomes, retry budgets, and stale
 * result rejection.
 */
class SoftwareInspectionTaskServiceTest {

    private SoftwareInspectionTaskRepository taskRepository;
    private SoftwareInspectionAttemptRepository attemptRepository;
    private SoftwarePolicyService policyService;
    private SoftwarePackageService packageService;
    private SoftwareInspectorWorkerRepository workerRepository;
    private SoftwareInspectionTaskService service;

    private static final Instant NOW = Instant.now();
    private static final SoftwarePolicySnapshot POLICY = new SoftwarePolicySnapshot(
            1, 1, SoftwarePolicyConfig.defaults(), "admin", NOW);

    @BeforeEach
    void setUp() {
        taskRepository = Mockito.mock(SoftwareInspectionTaskRepository.class);
        attemptRepository = Mockito.mock(SoftwareInspectionAttemptRepository.class);
        policyService = Mockito.mock(SoftwarePolicyService.class);
        workerRepository = Mockito.mock(SoftwareInspectorWorkerRepository.class);
        when(workerRepository.findById("worker-1")).thenReturn(Optional.of(new SoftwareInspectorWorker(
                "worker-1", 16, 16L * 1024 * 1024 * 1024, 1, NOW, "{}", 12L * 1024 * 1024 * 1024)));
        packageService = Mockito.mock(SoftwarePackageService.class);
        when(policyService.findActive()).thenReturn(POLICY);
        when(policyService.requireActive()).thenReturn(POLICY);
        when(policyService.requireActiveForAdmission()).thenReturn(POLICY);
        when(taskRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        when(attemptRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
        service = new SoftwareInspectionTaskService(
                taskRepository, attemptRepository, policyService, packageService, workerRepository);
    }

    @Test
    void createForRevision_skipsExistingTasks() {
        when(taskRepository.findByPackageRevisionId(11L))
                .thenReturn(Optional.of(new SoftwareInspectionTask(11L, 1L, 3, POLICY, "k", SoftwarePackageFormat.MSI, 1024L)));
        service.createForRevision(revision(11L, SoftwarePackageFormat.MSI));
        verify(taskRepository, never()).save(any());
    }

    @Test
    void archiveUploadCreatesRetrievableValidationTask() {
        java.util.Map<Long, SoftwareInspectionTask> persisted = new java.util.HashMap<>();
        when(taskRepository.save(any())).thenAnswer(invocation -> {
            SoftwareInspectionTask saved = invocation.getArgument(0);
            assignId(saved, 90L);
            persisted.put(90L, saved);
            return saved;
        });
        when(taskRepository.findById(90L)).thenAnswer(ignored -> Optional.ofNullable(persisted.get(90L)));
        service.createForRevision(revision(10L, SoftwarePackageFormat.ZIP));
        assertThat(service.getTask(90L).getStatus()).isEqualTo(SoftwareInspectionTaskStatus.PENDING);
        assertThat(service.getTask(90L).getFormat()).isEqualTo(SoftwarePackageFormat.ZIP);
    }

    @Test
    void createForRevision_snapshotsActivePolicy() {
        service.createForRevision(revision(11L, SoftwarePackageFormat.MSI));

        var saved = captureSavedTask();
        assertThat(saved.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.PENDING);
        assertThat(saved.getMaxAttempts()).isEqualTo(3);
        assertThat(saved.getPolicyRevision()).isEqualTo(1L);
        assertThat(saved.getTotalTimeoutSeconds()).isEqualTo(15 * 60);
        assertThat(saved.getSubprocessTimeoutSeconds()).isEqualTo(60);
        assertThat(saved.getMaxExtractedEntries()).isEqualTo(10_000);
    }

    @Test
    void claim_doesNotExceedActiveWorkerPolicyLimit() {
        when(taskRepository.countActiveLeases("worker-1", NOW))
                .thenReturn((long) POLICY.config().maxConcurrentInspectionsPerWorker());
        when(taskRepository.findClaimable(1, NOW)).thenReturn(List.of(pendingTask(7L)));
        assertThat(service.claim("worker-1", NOW)).isNull();
    }

    @Test
    void expiredLeaseCannotSubmitOrExtendEvenBeforeReclamation() {
        var expired = pendingTask(33L);
        expired.claim("worker-1", "token", POLICY, Instant.now().minusSeconds(300),
                Instant.now().minusSeconds(1));
        when(taskRepository.findByIdForUpdate(33L)).thenReturn(Optional.of(expired));
        assertThatThrownBy(() -> service.heartbeat(33L, "worker-1", "token"))
                .isInstanceOf(DomainConflictException.class);
        assertThatThrownBy(() -> service.submitResult(33L, "worker-1", "token", succeeded("{}")))
                .isInstanceOf(DomainConflictException.class);
    }

    @Test
    void reclaimedLeaseKeepsLostAttemptInPublicHistory() {
        var task = pendingTask(34L);
        task.claim("lost-worker", "old-token", POLICY, NOW.minusSeconds(300), NOW.minusSeconds(1));
        when(taskRepository.findClaimable(1, NOW)).thenReturn(List.of(task));
        when(taskRepository.findById(34L)).thenReturn(Optional.of(task));
        List<SoftwareInspectionAttempt> history = new java.util.ArrayList<>();
        when(attemptRepository.save(any())).thenAnswer(invocation -> {
            SoftwareInspectionAttempt attempt = invocation.getArgument(0);
            history.add(attempt);
            return attempt;
        });
        when(attemptRepository.findByTaskIdOrderById(34L)).thenAnswer(ignored -> history);
        service.claim("worker-1", NOW);
        assertThat(service.attemptsOf(34L)).hasSize(1);
        assertThat(service.attemptsOf(34L).getFirst().getOutcome()).isEqualTo(SoftwareInspectionOutcome.INFRA_FAILED);
    }

    @Test
    void unregisteredWorkerCannotClaimUnenforceablePolicy() {
        when(taskRepository.findClaimable(1, NOW)).thenReturn(List.of(pendingTask(7L)));
        assertThat(service.claim("unknown-worker", NOW)).isNull();
    }

    @Test
    void workerPresenceExpiresAndRetirementAllowsNormalReregistration() {
        java.util.Map<String, SoftwareInspectorWorker> reports = new java.util.HashMap<>();
        when(workerRepository.save(any())).thenAnswer(invocation -> {
            SoftwareInspectorWorker report = invocation.getArgument(0);
            reports.put(report.getWorkerId(), report);
            return report;
        });
        when(workerRepository.findById("new-worker"))
                .thenAnswer(ignored -> Optional.ofNullable(reports.get("new-worker")));
        when(taskRepository.findClaimable(1, NOW)).thenReturn(List.of(pendingTask(7L)));
        assertThat(service.reportWorker("new-worker", 1, 512L * 1024 * 1024, 0, "{}", NOW, 12L * 1024 * 1024 * 1024)).isEqualTo(1);
        assertThat(service.claim("new-worker", NOW)).isNotNull();
        assertThat(service.claim("new-worker", NOW.plusSeconds(181))).isNull();
        Mockito.doAnswer(invocation -> { reports.remove(invocation.getArgument(0)); return null; })
                .when(workerRepository).deleteById("new-worker");
        service.retireWorker("new-worker", NOW.plusSeconds(181));
        assertThat(service.claim("new-worker", NOW.plusSeconds(181))).isNull();
        service.reportWorker("new-worker", 1, 512L * 1024 * 1024, 1, "{}", NOW.plusSeconds(182), 12L * 1024 * 1024 * 1024);
        when(taskRepository.findClaimable(1, NOW.plusSeconds(182))).thenReturn(List.of(pendingTask(8L)));
        assertThat(service.claim("new-worker", NOW.plusSeconds(182))).isNotNull();
    }

    @Test
    void liveWorkerCannotBeRetired() {
        assertThatThrownBy(() -> service.retireWorker("worker-1", NOW))
                .isInstanceOf(DomainConflictException.class);
    }

    @Test
    void claim_returnsNullWhenNothingDue() {
        when(taskRepository.findClaimable(1, NOW)).thenReturn(List.of());
        assertThat(service.claim("worker-1", NOW)).isNull();
    }

    @Test
    void claim_allocatesTokenLeaseAndRefreshesPolicy() {
        SoftwareInspectionTask task = pendingTask(7L);
        when(taskRepository.findClaimable(1, NOW)).thenReturn(List.of(task));

        SoftwareInspectionTaskService.ClaimedTask claimed = service.claim("worker-1", NOW);

        assertThat(claimed.taskId()).isEqualTo(7L);
        assertThat(claimed.attemptNo()).isEqualTo(1);
        assertThat(claimed.attemptToken()).isNotBlank();
        assertThat(claimed.leaseExpiresAt()).isAfter(NOW);
        assertThat(task.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.LEASED);
        assertThat(task.getLeaseOwner()).isEqualTo("worker-1");
        assertThat(task.getAttemptCount()).isEqualTo(1);
        // stale snapshot from creation is refreshed at claim time
        assertThat(task.getPolicyRevision()).isEqualTo(1L);
    }

    @Test
    void heartbeat_rejectsStaleTokenOrWrongWorker() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        assertThatThrownBy(() -> service.heartbeat(7L, "worker-1", "wrong"))
                .isInstanceOf(DomainConflictException.class)
                .hasMessageContaining("error.software.inspection.leaseStale");
        assertThatThrownBy(() -> service.heartbeat(7L, "worker-2", "token-1"))
                .hasMessageContaining("error.software.inspection.leaseStale");
    }

    @Test
    void heartbeat_extendsLeaseForHolder() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        Instant newExpiry = service.heartbeat(7L, "worker-1", "token-1");

        assertThat(task.getLeaseExpiresAt()).isEqualTo(newExpiry);
    }

    @Test
    void submitResult_rejectsStaleLeaseWithoutRecording() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        assertThatThrownBy(() -> service.submitResult(7L, "worker-1", "expired-token",
                succeeded("{}")))
                .hasMessageContaining("error.software.inspection.leaseStale");
        verify(attemptRepository, never()).save(any());
    }

    @Test
    void submitResult_succeededWritesFieldsAndRecordsAttempt() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        var receipt = service.submitResult(7L, "worker-1", "token-1",
                new SoftwareInspectionTaskService.ResultSubmission(
                        SoftwareInspectionOutcome.SUCCEEDED, null, "{\"a\":1}",
                        "msiinfo", "1.0", NOW, NOW.plusSeconds(5)));

        assertThat(receipt.status()).isEqualTo(SoftwareInspectionTaskStatus.SUCCEEDED);
        assertThat(receipt.attemptNo()).isEqualTo(1);
        verify(packageService).applyInspectionExtractedFields(10L, "{\"a\":1}");
        var attempt = captureSavedAttempt();
        assertThat(attempt.getOutcome()).isEqualTo(SoftwareInspectionOutcome.SUCCEEDED);
        assertThat(attempt.getAttemptNo()).isEqualTo(1);
        assertThat(task.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.SUCCEEDED);
        assertThat(task.getAttemptToken()).isNull();
    }

    @Test
    void submitResult_succeededRequiresJsonObject() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        assertThatThrownBy(() -> service.submitResult(7L, "worker-1", "token-1", succeeded("[1,2]")))
                .hasMessageContaining("error.software.inspection.rawFieldsInvalid");
        assertThatThrownBy(() -> service.submitResult(7L, "worker-1", "token-1", succeeded(null)))
                .hasMessageContaining("error.software.inspection.rawFieldsInvalid");
    }

    @Test
    void submitResult_basicFailedIsTerminalAndRequiresErrorCode() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        assertThatThrownBy(() -> service.submitResult(7L, "worker-1", "token-1",
                new SoftwareInspectionTaskService.ResultSubmission(
                        SoftwareInspectionOutcome.BASIC_FAILED, " ", null, null, null, null, null)))
                .hasMessageContaining("error.software.inspection.errorCodeRequired");

        service.submitResult(7L, "worker-1", "token-1",
                new SoftwareInspectionTaskService.ResultSubmission(
                        SoftwareInspectionOutcome.BASIC_FAILED, "validation.traversal", null, null, null, null, null));
        assertThat(task.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.BASIC_FAILED);
    }

    @Test
    void submitResult_metadataFailedLandsInManualFillState() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        service.submitResult(7L, "worker-1", "token-1",
                new SoftwareInspectionTaskService.ResultSubmission(
                        SoftwareInspectionOutcome.METADATA_FAILED, "parser.missing", null, "msiinfo", "1", null, null));

        assertThat(task.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.METADATA_FAILED);
    }

    @Test
    void submitResult_infraFailedSchedulesBackoffThenExhausts() {
        SoftwareInspectionTask task = claimedTask(7L, "worker-1", "token-1");
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(task));

        service.submitResult(7L, "worker-1", "token-1",
                new SoftwareInspectionTaskService.ResultSubmission(
                        SoftwareInspectionOutcome.INFRA_FAILED, "worker.crash", null, null, null, null, null));
        assertThat(task.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.PENDING);
        // the service anchors the backoff on wall-clock result time
        assertThat(task.getNextAttemptNotBefore())
                .isCloseTo(Instant.now().plusSeconds(30),
                        org.assertj.core.api.Assertions.within(15, java.time.temporal.ChronoUnit.SECONDS));

        // second failure at attempt 2 still within budget
        when(taskRepository.findClaimable(1, NOW.plusSeconds(60))).thenReturn(List.of(task));
        service.claim("worker-1", NOW.plusSeconds(60));
        service.submitResult(7L, "worker-1", task.getAttemptToken(),
                new SoftwareInspectionTaskService.ResultSubmission(
                        SoftwareInspectionOutcome.INFRA_FAILED, "worker.crash", null, null, null, null, null));
        assertThat(task.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.PENDING);

        // attempt 3 (== max) exhausts the budget
        when(taskRepository.findClaimable(1, NOW.plusSeconds(120))).thenReturn(List.of(task));
        service.claim("worker-1", NOW.plusSeconds(120));
        service.submitResult(7L, "worker-1", task.getAttemptToken(),
                new SoftwareInspectionTaskService.ResultSubmission(
                        SoftwareInspectionOutcome.INFRA_FAILED, "worker.crash", null, null, null, null, null));
        assertThat(task.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.EXHAUSTED);
    }

    @Test
    void manualRetry_requiresFailedStateAndOwnBudget() {
        SoftwareInspectionTask succeeded = claimedTask(7L, "worker-1", "t");
        succeeded.applyOutcome(SoftwareInspectionOutcome.SUCCEEDED, NOW, null);
        when(taskRepository.findByIdForUpdate(7L)).thenReturn(Optional.of(succeeded));
        assertThatThrownBy(() -> service.manualRetry(7L))
                .hasMessageContaining("error.software.inspection.invalidState");

        SoftwareInspectionTask failed = new SoftwareInspectionTask(10L, 1L, 3, POLICY, "k", SoftwarePackageFormat.MSI, 1024L);
        failed.applyOutcome(SoftwareInspectionOutcome.BASIC_FAILED, NOW, null);
        when(taskRepository.findByIdForUpdate(8L)).thenReturn(Optional.of(failed));
        int attemptsBeforeRetry = failed.getAttemptCount();
        service.manualRetry(8L);
        assertThat(failed.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.PENDING);
        assertThat(failed.getManualRetryCount()).isEqualTo(1);
        // attempt numbering is monotonic audit evidence; the retry extends
        // the auto-budget horizon instead of resetting the counter
        assertThat(failed.getAttemptCount()).isEqualTo(attemptsBeforeRetry);
        assertThat(failed.getMaxAttempts()).isEqualTo(attemptsBeforeRetry + 3);
        assertThat(failed.getNextAttemptNotBefore()).isNull();

        failed.manualRetry(NOW);
        failed.manualRetry(NOW);
        assertThatThrownBy(() -> service.manualRetry(8L))
                .hasMessageContaining("error.software.inspection.retryBudgetExhausted");
    }

    @Test
    void manualRetry_resultSubmissionKeepsAttemptNumbersUnique() {
        SoftwareInspectionTask failed = new SoftwareInspectionTask(10L, 1L, 3, POLICY, "k", SoftwarePackageFormat.MSI, 1024L);
        failed.claim("worker-1", "tok-1", POLICY, NOW, NOW.plusSeconds(120));
        failed.applyOutcome(SoftwareInspectionOutcome.BASIC_FAILED, NOW, null);
        assertThat(failed.getAttemptCount()).isEqualTo(1);

        failed.manualRetry(NOW);
        failed.claim("worker-1", "tok-2", POLICY, NOW, NOW.plusSeconds(120));
        // the retried physical attempt is numbered 2 — colliding attempt rows
        // would violate the unique (task_id, attempt_no) history
        assertThat(failed.getAttemptCount()).isEqualTo(2);
        failed.applyOutcome(SoftwareInspectionOutcome.SUCCEEDED, NOW, null);
        assertThat(failed.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.SUCCEEDED);
    }

    @Test
    void reclaimExpiredLeases_exhaustsOnlySpentTasks() {
        SoftwareInspectionTask spent = new SoftwareInspectionTask(10L, 1L, 3, POLICY, "k", SoftwarePackageFormat.MSI, 1024L);
        spent.claim("worker-1", "t", POLICY, NOW.minusSeconds(600), NOW.minusSeconds(480));
        spent.applyOutcome(infraFailure(), NOW.minusSeconds(400), null);
        spent.claim("worker-1", "t2", POLICY, NOW.minusSeconds(300), NOW.minusSeconds(180));
        spent.applyOutcome(infraFailure(), NOW.minusSeconds(100), null);
        spent.claim("worker-1", "t3", POLICY, NOW.minusSeconds(90), NOW.minusSeconds(30));
        assignId(spent, 21L);

        SoftwareInspectionTask withBudget = new SoftwareInspectionTask(11L, 1L, 3, POLICY, "k", SoftwarePackageFormat.MSI, 1024L);
        withBudget.claim("worker-1", "t", POLICY, NOW.minusSeconds(600), NOW.minusSeconds(480));
        assignId(withBudget, 22L);

        when(taskRepository.findExpiredLeases(20, NOW)).thenReturn(List.of(spent, withBudget));

        int exhausted = service.reclaimExpiredLeases(NOW, 20);

        assertThat(exhausted).isEqualTo(1);
        assertThat(spent.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.EXHAUSTED);
        assertThat(withBudget.getStatus()).isEqualTo(SoftwareInspectionTaskStatus.LEASED);
        var lost = captureSavedAttempt();
        assertThat(lost.getTaskId()).isEqualTo(21L);
        assertThat(lost.getOutcome()).isEqualTo(SoftwareInspectionOutcome.INFRA_FAILED);
    }

    private SoftwareInspectionOutcome infraFailure() {
        return SoftwareInspectionOutcome.INFRA_FAILED;
    }

    private SoftwareInspectionTaskService.ResultSubmission succeeded(String rawFields) {
        return new SoftwareInspectionTaskService.ResultSubmission(
                SoftwareInspectionOutcome.SUCCEEDED, null, rawFields, "msiinfo", "1.0", NOW, NOW);
    }

    private SoftwareInspectionTask pendingTask(long id) {
        SoftwareInspectionTask task = new SoftwareInspectionTask(
                10L, 1L, 3,
                new SoftwarePolicySnapshot(0, 1, SoftwarePolicyConfig.defaults(), "admin", NOW),
                "software/packages/x/i.msi", SoftwarePackageFormat.MSI, 1024L);
        assignId(task, id);
        return task;
    }

    private SoftwareInspectionTask claimedTask(long id, String workerId, String token) {
        SoftwareInspectionTask task = pendingTask(id);
        task.claim(workerId, token, POLICY, NOW, NOW.plusSeconds(120));
        return task;
    }

    private SoftwarePackageRevision revision(long id, SoftwarePackageFormat format) {
        SoftwarePackageRevision revision = new SoftwarePackageRevision(
                1L, 1L, 1, SoftwareTargetOs.WINDOWS, SoftwareTargetArch.X86_64, null, null,
                format, "1.0.0.0", null, "installer.msi", "a".repeat(64), 1024,
                "software/packages/x/i.msi", "admin-1");
        assignId(revision, id);
        return revision;
    }

    private SoftwareInspectionTask captureSavedTask() {
        var saved = org.mockito.ArgumentCaptor.forClass(SoftwareInspectionTask.class);
        verify(taskRepository).save(saved.capture());
        return saved.getValue();
    }

    private SoftwareInspectionAttempt captureSavedAttempt() {
        var saved = org.mockito.ArgumentCaptor.forClass(SoftwareInspectionAttempt.class);
        Mockito.verify(attemptRepository, Mockito.atLeastOnce()).save(saved.capture());
        return saved.getValue();
    }

    private static void assignId(Object entity, long id) {
        try {
            Field field = entity.getClass().getDeclaredField("id");
            field.setAccessible(true);
            field.set(entity, id);
        } catch (ReflectiveOperationException ex) {
            throw new IllegalStateException(ex);
        }
    }
}
