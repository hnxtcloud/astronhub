package com.iflytek.skillhub.task;

import com.iflytek.skillhub.domain.software.SoftwarePolicyDeploymentLimits;
import com.iflytek.skillhub.domain.software.SoftwareServiceNodeRegistry;
import java.net.InetAddress;
import java.net.UnknownHostException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Reports deployment declarations, never probes a proxy or claims to reconfigure it. */
@Component
@ConditionalOnProperty(name = "skillhub.software.node.reporting-enabled", havingValue = "true", matchIfMissing = true)
public class SoftwareServiceNodeReportTask {
    private final SoftwareServiceNodeRegistry registry;
    private final SoftwarePolicyDeploymentLimits limits;
    private final String nodeId;
    public SoftwareServiceNodeReportTask(SoftwareServiceNodeRegistry registry, SoftwarePolicyDeploymentLimits limits,
            @Value("${skillhub.software.node.id:${SOFTWARE_NODE_ID:}}") String configuredId) {
        this.registry = registry; this.limits = limits;
        try {
            nodeId = configuredId.isBlank() ? InetAddress.getLocalHost().getHostName() : configuredId;
        } catch (UnknownHostException ex) {
            throw new IllegalStateException("Configure SOFTWARE_NODE_ID with a unique stable instance ID", ex);
        }
        if (nodeId.isBlank() || nodeId.length() > 200) {
            throw new IllegalStateException("SOFTWARE_NODE_ID must contain between 1 and 200 characters");
        }
    }
    @Scheduled(fixedRate = 5000)
    public void report() { registry.report(nodeId, limits.proxyMaxBodyBytes()); }
}
