package com.iflytek.skillhub.domain.environment;

import static com.iflytek.skillhub.domain.environment.EnvironmentLayer.ASSIGNMENT;
import static com.iflytek.skillhub.domain.environment.EnvironmentLayer.DEPARTMENT;
import static com.iflytek.skillhub.domain.environment.EnvironmentLayer.ENTERPRISE;
import static com.iflytek.skillhub.domain.environment.EnvironmentLayer.PERSONAL;
import static com.iflytek.skillhub.domain.environment.EnvironmentLayer.POSITION;
import static com.iflytek.skillhub.domain.environment.EnvironmentLayer.PROJECT;
import static com.iflytek.skillhub.domain.environment.EnvironmentRule.invalid;

import com.iflytek.skillhub.domain.organization.OrganizationAccessGuard;
import com.iflytek.skillhub.domain.organization.OrganizationAccessSnapshot;
import com.iflytek.skillhub.domain.organization.OrganizationMembership;
import com.iflytek.skillhub.domain.organization.OrganizationMembershipRepository;
import com.iflytek.skillhub.domain.organization.OrganizationRole;
import com.iflytek.skillhub.domain.organization.OrganizationRoleBindingRepository;
import com.iflytek.skillhub.domain.shared.exception.DomainForbiddenException;
import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Service;

/** Resolves current membership at every read. No user-selected department or position is trusted. */
@Service
public class EnvironmentPolicyService {
    private final OrganizationAccessGuard guard;
    private final OrganizationMembershipRepository memberships;
    private final OrganizationRoleBindingRepository roles;
    private final EnvironmentRepository repository;
    private final Clock clock;

    public EnvironmentPolicyService(OrganizationAccessGuard guard, OrganizationMembershipRepository memberships,
                                    OrganizationRoleBindingRepository roles, EnvironmentRepository repository, Clock clock) {
        this.guard = guard;
        this.memberships = memberships;
        this.roles = roles;
        this.repository = repository;
        this.clock = clock;
    }

    public EnvironmentDocument profile(String org, String user, EnvironmentLayer layer, String key) {
        OrganizationAccessSnapshot current = guard.requireCurrent(org, user);
        if (layer == null || layer == ASSIGNMENT) {
            throw invalid();
        }
        if (layer == PERSONAL) {
            if (key != null) {
                throw invalid();
            }
            return get(org, layer, current.membershipId());
        }
        requireRole(org, user, OrganizationRole.ORG_OWNER);
        if (layer == ENTERPRISE && key == null) {
            return get(org, layer, org);
        }
        if (layer == DEPARTMENT && key != null && !key.isBlank() && key.length() <= 256
                && key.equals(key.strip()) && key.chars().noneMatch(Character::isISOControl)) {
            return get(org, layer, key);
        }
        if ((layer == POSITION || layer == PROJECT) && validKey(key)) {
            return get(org, layer, key);
        }
        throw invalid();
    }

    public EnvironmentDocument replaceProfile(String org, String user, EnvironmentLayer layer, String key,
                                               Long revision, List<EnvironmentRule> rules) {
        EnvironmentDocument document = profile(org, user, layer, key);
        if (rules == null || rules.size() > 200) {
            throw invalid();
        }
        Set<String> ids = new HashSet<>();
        for (EnvironmentRule rule : rules) {
            if (rule == null || !ids.add(rule.id())) {
                throw invalid();
            }
            rule.validate(layer == PERSONAL);
        }
        document.update(revision, rules, null, List.of());
        return repository.save(document);
    }

    public EnvironmentDocument assignment(String org, String user, String target) {
        guard.requireCurrent(org, user);
        requireRole(org, user, OrganizationRole.MEMBER_ADMIN);
        if (target == null || target.isBlank() || !target.equals(target.strip())) {
            throw invalid();
        }
        return get(org, ASSIGNMENT, guard.requireCurrent(org, target).membershipId());
    }

    public String department(String org, EnvironmentDocument mapping) {
        return member(org, mapping.getScopeKey()).getDepartment();
    }

    private OrganizationMembership member(String org, String membershipId) {
        return memberships.findByOrganizationIdAndId(org, membershipId)
                .orElseThrow(EnvironmentPolicyService::forbidden);
    }

    public EnvironmentDocument assign(String org, String user, String target, Long revision, String department, String position,
                                      List<String> projects) {
        EnvironmentDocument document = assignment(org, user, target);
        if ((position != null && !validKey(position)) || projects == null || projects.size() > 100
                || !projects.stream().allMatch(EnvironmentPolicyService::validKey)
                || Set.copyOf(projects).size() != projects.size()) {
            throw invalid();
        }
        var member = member(org, document.getScopeKey());
        String next = department == null ? member.getDepartment() : department;
        boolean changed = !java.util.Objects.equals(next, member.getDepartment())
                || !java.util.Objects.equals(document.getPositionKey(), position)
                || !Set.copyOf(document.getProjects()).equals(Set.copyOf(projects));
        document.update(revision, List.of(), position, projects);
        if (changed) {
            member.recordEnvironmentChange(next, Instant.now(clock));
            memberships.save(member);
        }
        document.bindMembership(member.getAuthorityVersion());
        return repository.save(document);
    }

    public record Origin(EnvironmentLayer layer, String key, long revision) {
        static Origin of(EnvironmentDocument doc) {
            return new Origin(doc.getLayer(), doc.getScopeKey(), doc.revision());
        }
    }

    public record Selection(EnvironmentRule rule, Origin origin, boolean approvalRequired, boolean denied) {}
    public record Resolution(OrganizationAccessSnapshot identity, String department, String position,
                             List<String> projects, String project, List<Origin> layers,
                             List<Selection> resources, List<String> deniedCoordinates) {}

    public Resolution resolve(String org, String user, String project) {
        OrganizationAccessSnapshot current = guard.requireCurrent(org, user);
        String member = current.membershipId();
        OrganizationMembership membership = member(org, member);
        String department = membership.getDepartment();
        EnvironmentDocument mapping = get(org, ASSIGNMENT, member);
        if (project != null && !mapping.getProjects().contains(project)) {
            throw forbidden();
        }
        List<EnvironmentDocument> layers = new ArrayList<>();
        layers.add(get(org, ENTERPRISE, org));
        if (department != null && !department.isBlank()) {
            layers.add(get(org, DEPARTMENT, department));
        }
        if (mapping.getPositionKey() != null) {
            layers.add(get(org, POSITION, mapping.getPositionKey()));
        }
        if (project != null) {
            layers.add(get(org, PROJECT, project));
        }
        layers.add(get(org, PERSONAL, member));
        Set<String> approvals = new HashSet<>();
        Set<String> denials = new java.util.TreeSet<>();
        var selected = new LinkedHashMap<String, Selection>();
        for (EnvironmentDocument layer : layers) {
            for (EnvironmentRule rule : layer.getResources()) {
                String source = rule.sourceCoordinate();
                if (rule.denied()) {
                    denials.add(source);
                    continue;
                }
                if (rule.approvalRequired()) {
                    approvals.add(source);
                }
                // Lock both the dependency ID and the underlying package. Renaming an
                // entry or consuming a software package as a tool cannot bypass a pin.
                if (selected.values().stream().anyMatch(s -> s.rule().mandatory()
                        && (s.rule().id().equals(rule.id()) || s.rule().sourceCoordinate().equals(source)
                        || s.rule().coordinate().equals(rule.coordinate())))) {
                    continue;
                }
                if (rule.mandatory()) {
                    selected.values().removeIf(s -> s.rule().sourceCoordinate().equals(source)
                            || s.rule().coordinate().equals(rule.coordinate()));
                }
                selected.put(rule.id(), new Selection(rule, Origin.of(layer), false, false));
            }
        }
        List<Selection> resources = selected.values().stream().map(s -> new Selection(s.rule(), s.origin(),
                approvals.contains(s.rule().sourceCoordinate()), denials.contains(s.rule().sourceCoordinate()))).toList();
        return new Resolution(current, department, mapping.getPositionKey(), mapping.getProjects(), project,
                layers.stream().map(Origin::of).toList(), resources, List.copyOf(denials));
    }

    private static boolean validKey(String key) {
        return key != null && key.matches("[A-Za-z0-9_-]{1,64}");
    }

    private EnvironmentDocument get(String org, EnvironmentLayer layer, String key) {
        return repository.find(org, layer, key).orElseGet(() -> new EnvironmentDocument(org, layer, key));
    }

    private void requireRole(String org, String user, OrganizationRole role) {
        if (roles.findActiveByOrganizationIdAndUserIdAndRole(org, user, role).isEmpty()) {
            throw forbidden();
        }
    }

    private static DomainForbiddenException forbidden() {
        return new DomainForbiddenException("error.organization.permission.denied");
    }
}
