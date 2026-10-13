package com.iflytek.skillhub.domain.software;

import java.time.Instant;
import java.util.List;
import org.springframework.stereotype.Service;

/** Publication uses every persisted report, including stale reports until explicitly retired. */
@Service
public class SoftwareServiceNodeCapabilityValidator implements SoftwarePolicyCapabilityValidator {
    private final SoftwareServiceNodeRepository nodes;
    public SoftwareServiceNodeCapabilityValidator(SoftwareServiceNodeRepository nodes) { this.nodes = nodes; }
    @Override
    public List<SoftwarePolicyConfig.Violation> validateExpansion(SoftwarePolicyConfig current,
                                                                 SoftwarePolicyConfig candidate) {
        if (candidate.chunkSizeBytes() <= current.chunkSizeBytes()) { return List.of(); }
        var reports = nodes.findAll();
        if (reports.isEmpty()) {
            return List.of(SoftwarePolicyConfig.Violation.of("chunkSizeBytes",
                    "error.software.settings.nodeCapabilitiesUnknown"));
        }
        Instant now = Instant.now();
        return reports.stream().filter(node -> !node.isOnline(now) || node.getRequestBodyLimitBytes() <= 0
                || candidate.chunkSizeBytes() > node.getRequestBodyLimitBytes())
                .map(node -> SoftwarePolicyConfig.Violation.of("chunkSizeBytes",
                        "error.software.settings.nodeCapacityExceeded", node.getNodeId(), node.getRequestBodyLimitBytes()))
                .toList();
    }
}
