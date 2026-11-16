package com.iflytek.skillhub.domain.software.service;

import com.iflytek.skillhub.domain.software.*;

import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Service;

/** Conservative policy publication boundary for registered worker capabilities. */
@Service
public class SoftwareInspectorCapabilityService implements SoftwarePolicyCapabilityValidator {
    private final SoftwareInspectorWorkerRepository workers;
    public SoftwareInspectorCapabilityService(SoftwareInspectorWorkerRepository workers) { this.workers = workers; }
    @Override
    public List<SoftwarePolicyConfig.Violation> validateExpansion(SoftwarePolicyConfig current, SoftwarePolicyConfig candidate) {
        boolean expanding = candidate.maxPackageBytes() > current.maxPackageBytes()
                || candidate.maxConcurrentInspectionsPerWorker() > current.maxConcurrentInspectionsPerWorker()
                || candidate.inspectionSoftMemoryLimitBytes() > current.inspectionSoftMemoryLimitBytes()
                || candidate.inspectionMaxExtractedBytes() > current.inspectionMaxExtractedBytes()
                || candidate.inspectionMaxExtractedEntries() > current.inspectionMaxExtractedEntries()
                || candidate.inspectionTotalTimeoutSeconds() > current.inspectionTotalTimeoutSeconds()
                || candidate.inspectionSubprocessTimeoutSeconds() > current.inspectionSubprocessTimeoutSeconds();
        if (!expanding) { return List.of(); }
        var reports = workers.findAll();
        if (reports.isEmpty()) {
            return List.of(SoftwarePolicyConfig.Violation.of("workerCapabilities",
                    "error.software.settings.invalid", "workerCapabilities: no registered worker"));
        }
        Instant now = Instant.now();
        return reports.stream().filter(worker -> !worker.isOnline(now)
                || candidate.maxConcurrentInspectionsPerWorker() > worker.getMaxConcurrentInspections()
                || candidate.maxPackageBytes() > worker.getCacheLimitBytes() / Math.max(1, candidate.maxConcurrentInspectionsPerWorker()) - 67108864L
                || candidate.inspectionSoftMemoryLimitBytes() <= 0
                || candidate.maxConcurrentInspectionsPerWorker()
                    > worker.getMemoryLimitBytes() / Math.max(1, candidate.inspectionSoftMemoryLimitBytes()))
                .map(worker -> SoftwarePolicyConfig.Violation.of("workerCapabilities",
                        "error.software.settings.invalid", "workerCapabilities: " + worker.getWorkerId()
                                + "; online=" + worker.isOnline(now)
                                + "; cacheBytes=" + worker.getCacheLimitBytes()
                                + "; packageCeilingBytes=" + Math.max(0, worker.getCacheLimitBytes() / Math.max(1, candidate.maxConcurrentInspectionsPerWorker()) - 67108864L)
                                + "; maxConcurrency=" + worker.getMaxConcurrentInspections()
                                + "; memoryBytes=" + worker.getMemoryLimitBytes()))
                .toList();
    }
}
