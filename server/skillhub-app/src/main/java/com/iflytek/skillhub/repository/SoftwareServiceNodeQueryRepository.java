package com.iflytek.skillhub.repository;

import com.iflytek.skillhub.domain.software.SoftwareServiceNodeRepository;
import com.iflytek.skillhub.dto.software.SoftwareServiceNodeResponse;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class SoftwareServiceNodeQueryRepository {
    private final SoftwareServiceNodeRepository nodes;
    public SoftwareServiceNodeQueryRepository(SoftwareServiceNodeRepository nodes) { this.nodes = nodes; }
    @Transactional(readOnly = true)
    public List<SoftwareServiceNodeResponse> list() {
        Instant now = Instant.now();
        return nodes.findAll().stream().map(node -> new SoftwareServiceNodeResponse(node.getNodeId(),
                node.getRequestBodyLimitBytes(), node.getReportedPolicyRevision(), node.getLastSeenAt(),
                node.isOnline(now), node.getRequestBodyLimitBytes() > 0))
                .sorted(Comparator.comparing(SoftwareServiceNodeResponse::nodeId)).toList();
    }
}
