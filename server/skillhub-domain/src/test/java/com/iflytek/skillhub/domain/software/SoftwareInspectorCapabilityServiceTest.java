package com.iflytek.skillhub.domain.software;
import com.iflytek.skillhub.domain.software.service.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import java.util.List;
import org.junit.jupiter.api.Test;

class SoftwareInspectorCapabilityServiceTest {
    @Test
    void expansionRequiresKnownOnlineWorkerCapacity() {
        var repository = mock(SoftwareInspectorWorkerRepository.class);
        when(repository.findAll()).thenReturn(List.of());
        var service = new SoftwareInspectorCapabilityService(repository);
        assertThat(service.validateExpansion(SoftwarePolicyConfig.defaults(), twoTasks())).isNotEmpty();
    }
    @Test
    void sharedLimitsRequireEveryWorkerOnlineAndEnoughAggregateMemory() {
        var repository = mock(SoftwareInspectorWorkerRepository.class);
        var service = new SoftwareInspectorCapabilityService(repository);
        when(repository.findAll()).thenReturn(List.of(new SoftwareInspectorWorker("small", 2,
                512L * 1024 * 1024, 1, java.time.Instant.now(), "{}", 12L * 1024 * 1024 * 1024)));
        assertThat(service.validateExpansion(SoftwarePolicyConfig.defaults(), twoTasks())).hasSize(1);
        when(repository.findAll()).thenReturn(List.of(new SoftwareInspectorWorker("offline", 2,
                1024L * 1024 * 1024, 1, java.time.Instant.now().minusSeconds(181), "{}", 12L * 1024 * 1024 * 1024)));
        assertThat(service.validateExpansion(SoftwarePolicyConfig.defaults(), twoTasks())).hasSize(1);
        when(repository.findAll()).thenReturn(List.of(new SoftwareInspectorWorker("ready", 2,
                1024L * 1024 * 1024, 1, java.time.Instant.now(), "{}", 12L * 1024 * 1024 * 1024)));
        assertThat(service.validateExpansion(SoftwarePolicyConfig.defaults(), twoTasks())).isEmpty();
    }

    @Test
    void reducingLimitsDoesNotNeedWorkerAvailability() {
        var repository = mock(SoftwareInspectorWorkerRepository.class);
        when(repository.findAll()).thenReturn(List.of());
        assertThat(new SoftwareInspectorCapabilityService(repository)
                .validateExpansion(twoTasks(), SoftwarePolicyConfig.defaults())).isEmpty();
    }

    @Test
    void cacheBudgetMustCoverEveryConcurrentPackageAndScratchReservation() {
        var repository = mock(SoftwareInspectorWorkerRepository.class);
        var service = new SoftwareInspectorCapabilityService(repository);
        when(repository.findAll()).thenReturn(List.of(new SoftwareInspectorWorker("disk-small", 2,
                1024L * 1024 * 1024, 1, java.time.Instant.now(), "{}", 10L * 1024 * 1024 * 1024)));
        assertThat(service.validateExpansion(SoftwarePolicyConfig.defaults(), twoTasks())).hasSize(1);
    }

    private SoftwarePolicyConfig twoTasks() {
        var c = SoftwarePolicyConfig.defaults();
        return new SoftwarePolicyConfig(c.maxPackageBytes(), c.totalQuotaBytes(), c.maxActiveUploadsPerAdmin(),
                c.chunkSizeBytes(), c.uploadIdleTimeoutMinutes(), c.failedTempRetentionHours(), c.cleanupScanIntervalMinutes(),
                2, c.inspectionTotalTimeoutSeconds(), c.inspectionSubprocessTimeoutSeconds(), c.inspectionSoftMemoryLimitBytes(),
                c.inspectionMaxExtractedBytes(), c.inspectionMaxExtractedEntries(), c.maxAutoInspectionAttempts(), c.downloadSessionIdleTimeoutMinutes());
    }
}
