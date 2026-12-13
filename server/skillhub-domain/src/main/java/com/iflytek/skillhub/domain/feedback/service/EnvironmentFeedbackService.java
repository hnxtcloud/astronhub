package com.iflytek.skillhub.domain.feedback.service;

import com.iflytek.skillhub.domain.feedback.DeploymentReport;
import com.iflytek.skillhub.domain.feedback.DeploymentReport.Entry;
import com.iflytek.skillhub.domain.feedback.DeploymentReport.Installation;
import com.iflytek.skillhub.domain.feedback.EnvironmentFeedbackRepository;
import com.iflytek.skillhub.domain.feedback.ResourceBudget;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.function.Consumer;
import org.springframework.stereotype.Service;

/** Reports are advisory. Only the last verified snapshot of each deployment contributes seats and dependencies. */
@Service
public class EnvironmentFeedbackService {

    private static final Duration WINDOW = Duration.ofDays(30);
    static final int MAX_REPORTS = 100_000;
    static final int MAX_RESOURCES = 100_000;
    static final int MAX_DEPENDENCIES = 500_000;
    static final int MAX_BUDGETS = 10_000;
    private final EnvironmentFeedbackRepository repository;
    private final Clock clock;

    public EnvironmentFeedbackService(EnvironmentFeedbackRepository repository, Clock clock) {
        this.repository = repository;
        this.clock = clock;
    }

    public record Allowance(ResourceBudget.Terms terms, int occupied, int excess, long estimatedCostMinor) {
    }

    public record Summary(Instant since, boolean truncated, long attempts, long failedAttempts, int deployments,
                          Map<String, Long> uses, Map<String, Long> applied,
                          Map<String, Map<String, Map<String, Long>>> failures,
                          Map<String, Map<String, Integer>> versions,
                          Map<String, Set<String>> dependencies, List<Allowance> allowances) {
    }

    public record Impact(Instant since, boolean truncated, String coordinate, int deployments, Set<String> direct,
                         Set<String> transitive, Map<String, Set<String>> impactedVersions) {
    }

    public Summary summary(String organizationId) {
        Instant since = clock.instant().minus(WINDOW);
        Statistics stats = new Statistics();
        boolean truncated = scan(organizationId, since, stats::event, stats::snapshot);
        var budgets = repository.budgets(organizationId, MAX_BUDGETS + 1);
        var allowances = budgets.stream().limit(MAX_BUDGETS).map(ResourceBudget::terms)
                .map(terms -> {
                    int seats = stats.seats.getOrDefault(terms.coordinate(), 0);
                    return new Allowance(terms, seats, Math.max(0, seats - terms.seats()), seats * terms.unitCostMinor());
                }).toList();
        return new Summary(since, truncated || budgets.size() > MAX_BUDGETS, stats.attempts,
                stats.failedAttempts, stats.deployments, stats.uses, stats.applied,
                stats.failures, stats.versions, stats.dependencies, allowances);
    }

    public Impact impact(String organizationId, String coordinate) {
        DeploymentReport.requireCoordinate(coordinate);
        Instant since = clock.instant().minus(WINDOW);
        Change change = new Change(coordinate);
        boolean truncated = scan(organizationId, since, ignored -> { }, change::snapshot);
        change.indirect.removeAll(change.direct);
        return new Impact(since, truncated, coordinate, change.deployments, change.direct, change.indirect, change.versions);
    }

    /** Stop at a whole receipt boundary. A large tenant must never be shown partial totals as complete. */
    private boolean scan(String organizationId, Instant since, Consumer<DeploymentReport> event,
                         Consumer<List<Entry>> snapshot) {
        Set<Installation> seen = new HashSet<>();
        int count = 0;
        int resources = 0;
        int dependencies = 0;
        try (var reports = repository.recent(organizationId, since)) {
            var rows = reports.iterator();
            while (rows.hasNext()) {
                DeploymentReport report = rows.next();
                count++;
                resources += report.getEntries().size();
                for (Entry entry : report.getEntries()) {
                    dependencies += entry.needs().size() + (entry.source() == null ? 0 : 1);
                }
                if (count > MAX_REPORTS || resources > MAX_RESOURCES || dependencies > MAX_DEPENDENCIES) {
                    return true;
                }
                event.accept(report);
                if (!report.isUse() && !report.failed() && seen.add(report.installation())) {
                    snapshot.accept(report.getEntries());
                }
            }
            return false;
        }
    }

    private static final class Statistics {
        private long attempts;
        private long failedAttempts;
        private int deployments;
        private final Map<String, Long> uses = new TreeMap<>();
        private final Map<String, Long> applied = new TreeMap<>();
        private final Map<String, Map<String, Map<String, Long>>> failures = new TreeMap<>();
        private final Map<String, Map<String, Integer>> versions = new TreeMap<>();
        private final Map<String, Set<String>> dependencies = new TreeMap<>();
        private final Map<String, Integer> seats = new HashMap<>();

        private void event(DeploymentReport report) {
            if (report.isUse()) {
                uses.merge(report.getEntries().getFirst().coordinate(), 1L, Long::sum);
                return;
            }
            attempts++;
            for (Entry entry : report.getEntries()) {
                if (entry.applied()) {
                    applied.merge(entry.coordinate(), 1L, Long::sum);
                }
                if (entry.failure() != null) {
                    failedAttempts++;
                    failures.computeIfAbsent(entry.coordinate(), key -> new TreeMap<>())
                            .computeIfAbsent(entry.version(), key -> new TreeMap<>())
                            .merge(entry.failure().name(), 1L, Long::sum);
                }
            }
        }

        private void snapshot(List<Entry> entries) {
            if (entries.isEmpty()) {
                return;
            }
            deployments++;
            Map<String, String> names = new HashMap<>();
            Set<String> occupied = new HashSet<>();
            for (Entry entry : entries) {
                String coordinate = entry.coordinate();
                names.put(entry.id(), coordinate);
                occupied.add(coordinate);
                versions.computeIfAbsent(coordinate, key -> new TreeMap<>()).merge(entry.version(), 1, Integer::sum);
                Set<String> needs = dependencies.computeIfAbsent(coordinate, key -> new TreeSet<>());
                entry.needs().forEach(id -> needs.add(names.get(id)));
                if (entry.source() != null) {
                    needs.add(entry.source());
                    occupied.add(entry.source());
                }
            }
            occupied.forEach(coordinate -> seats.merge(coordinate, 1, Integer::sum));
        }
    }

    private static final class Change {
        private final String coordinate;
        private final Set<String> direct = new TreeSet<>();
        private final Set<String> indirect = new TreeSet<>();
        private final Map<String, Set<String>> versions = new TreeMap<>();
        private int deployments;

        private Change(String coordinate) {
            this.coordinate = coordinate;
        }

        // Walk each deployment in dependency order. Joining graphs first would invent paths across projects.
        private void snapshot(List<Entry> entries) {
            Set<String> roots = new HashSet<>();
            Set<String> affected = new HashSet<>();
            for (Entry entry : entries) {
                if (coordinate.equals(entry.coordinate())) {
                    roots.add(entry.id());
                } else if (coordinate.equals(entry.source()) || entry.needs().stream().anyMatch(roots::contains)) {
                    direct.add(entry.coordinate());
                } else if (entry.needs().stream().anyMatch(affected::contains)) {
                    indirect.add(entry.coordinate());
                } else {
                    continue;
                }
                affected.add(entry.id());
                versions.computeIfAbsent(entry.coordinate(), key -> new TreeSet<>()).add(entry.version());
            }
            if (!affected.isEmpty()) {
                deployments++;
            }
        }
    }
}
