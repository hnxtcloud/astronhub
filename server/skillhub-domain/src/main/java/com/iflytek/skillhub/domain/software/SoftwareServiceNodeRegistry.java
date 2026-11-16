package com.iflytek.skillhub.domain.software;
import com.iflytek.skillhub.domain.software.service.*;

import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Report/retirement writes serialize with policy publication, so validation cannot miss a report. */
@Service
public class SoftwareServiceNodeRegistry {
    private final SoftwareServiceNodeRepository nodes;
    private final SoftwarePolicyService policies;
    public SoftwareServiceNodeRegistry(SoftwareServiceNodeRepository nodes, SoftwarePolicyService policies) {
        this.nodes = nodes; this.policies = policies;
    }
    @Transactional
    public void report(String nodeId, long requestBodyLimitBytes) {
        if (nodeId == null || nodeId.isBlank() || nodeId.length() > 200 || requestBodyLimitBytes < 0) {
            throw new IllegalArgumentException("Invalid service node deployment declaration");
        }
        if (policies.findActive() == null) { return; }
        var snapshot = policies.requireActiveForAdmission();
        nodes.save(new SoftwareServiceNode(nodeId, requestBodyLimitBytes, snapshot.revision(), Instant.now()));
    }
    @Transactional
    public SoftwareServiceNode retire(String nodeId) {
        policies.requireActiveForAdmission();
        var node = nodes.findById(nodeId).orElseThrow(() ->
                new DomainBadRequestException("error.software.settings.invalid", "nodeId"));
        if (node.isOnline(Instant.now())) {
            throw new DomainConflictException("error.software.settings.nodeStillOnline");
        }
        nodes.deleteById(nodeId);
        return node;
    }
}
