package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.audit.AuditDetail;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.environment.EnvironmentDocument;
import com.iflytek.skillhub.domain.environment.EnvironmentLayer;
import com.iflytek.skillhub.domain.environment.EnvironmentPolicyService;
import com.iflytek.skillhub.dto.EnvironmentAssignment;
import com.iflytek.skillhub.dto.EnvironmentProfile;
import com.iflytek.skillhub.dto.EnvironmentResolution;
import com.iflytek.skillhub.dto.EnvironmentResolution.EnvironmentSelection;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class EnvironmentProfileAppService {
    private final EnvironmentPolicyService policy;
    private final EnvironmentAccessAppService access;
    private final AuditLogService audit;
    private final RequestIdAccessor requestIds;

    public EnvironmentProfileAppService(EnvironmentPolicyService policy, EnvironmentAccessAppService access,
                                        AuditLogService audit, RequestIdAccessor requestIds) {
        this.policy = policy;
        this.access = access;
        this.audit = audit;
        this.requestIds = requestIds;
    }

    public EnvironmentResolution resolve(String org, String user, String project) {
        var resolved = policy.resolve(org, user, project);
        var selections = resolved.resources().stream().map(s -> {
            String source = s.rule().sourceCoordinate();
            boolean allowed = !s.denied() && (!s.approvalRequired() || access.canUse(org, user, source, "install"));
            return new EnvironmentSelection(s.rule(), s.origin(), source, s.approvalRequired(), allowed);
        }).toList();
        return new EnvironmentResolution(resolved.identity(), resolved.department(), resolved.position(),
                resolved.projects(), project, resolved.layers(), selections, resolved.deniedCoordinates());
    }

    public EnvironmentProfile profile(String org, String user, EnvironmentLayer layer, String key) {
        var document = policy.profile(org, user, layer, key);
        return new EnvironmentProfile(layer, key, document.revision(), document.getResources());
    }

    @Transactional
    public EnvironmentProfile replace(String org, String user, EnvironmentProfile input) {
        var doc = policy.replaceProfile(org, user, input.layer(), input.key(), input.revision(), input.resources());
        record(org, user, doc);
        return new EnvironmentProfile(input.layer(), input.key(), doc.revision(), doc.getResources());
    }

    public EnvironmentAssignment assignment(String org, String user, String target) {
        var doc = policy.assignment(org, user, target);
        return new EnvironmentAssignment(target, doc.revision(), policy.department(org, doc), doc.getPositionKey(), doc.getProjects());
    }

    @Transactional
    public EnvironmentAssignment assign(String org, String user, EnvironmentAssignment input) {
        var doc = policy.assign(org, user, input.userId(), input.revision(), input.department(), input.position(), input.projects());
        record(org, user, doc);
        return new EnvironmentAssignment(input.userId(), doc.revision(), policy.department(org, doc), doc.getPositionKey(), doc.getProjects());
    }

    private void record(String org, String user, EnvironmentDocument doc) {
        audit.recordOrganizationAction(user, "ENVIRONMENT_UPDATED", org, "ENVIRONMENT", doc.getId().toString(),
                requestIds.current(), AuditDetail.builder().put("layer", doc.getLayer()).put("key", doc.getScopeKey())
                        .put("revision", doc.revision()).put("rules", doc.getResources().size()).build());
    }
}
