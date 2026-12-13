package com.iflytek.skillhub.domain.feedback;

import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** A bounded, ordered project snapshot or an explicit use event. Excludes paths, settings and exception text. */
@Entity
@Table(name = "organization_deployment_report")
public class DeploymentReport {

    private static final Pattern UUID_FORMAT = Pattern.compile("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}");
    private static final Pattern COORDINATE = Pattern.compile(
            "(?:(?:skill|mcp|plugin):@[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9._-]*"
                    + "|software:[a-z0-9][a-z0-9._-]*|runtime:(?:node|java|python)|tool:[a-z][a-z0-9_-]*)");
    private static final Pattern IDENTIFIER = Pattern.compile("[a-z][a-z0-9_-]{0,63}");
    private static final Pattern VERSION = Pattern.compile("[a-zA-Z0-9][a-zA-Z0-9._+-]{0,127}");
    private static final Set<String> ACTIONS = Set.of("setup", "sync", "repair", "use");

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "organization_id", nullable = false, length = 64)
    private String organizationId;

    @Column(name = "membership_id", nullable = false, length = 64)
    private String membershipId;

    @Column(name = "report_id", nullable = false, length = 36)
    private String reportId;

    @Column(name = "deployment_id", nullable = false, length = 36)
    private String deploymentId;

    @Column(nullable = false, length = 16)
    private String action;

    @Column(nullable = false, columnDefinition = "jsonb")
    @JdbcTypeCode(SqlTypes.JSON)
    private List<Entry> entries;

    @Column(name = "recorded_at", nullable = false)
    private Instant recordedAt;

    public enum Failure { INSTALL, VERIFY, POLICY }

    public record Entry(String id, String coordinate, String version, List<String> needs, String source,
                        boolean applied, Failure failure) {
    }

    public record Installation(String membershipId, String deploymentId) {
    }

    protected DeploymentReport() {
    }

    public DeploymentReport(String organizationId, String membershipId, String reportId, String deploymentId,
                            String action, List<Entry> entries, Instant recordedAt) {
        require(reportId != null && UUID_FORMAT.matcher(reportId).matches());
        require(deploymentId != null && UUID_FORMAT.matcher(deploymentId).matches());
        require(action != null && ACTIONS.contains(action));
        require(entries != null && entries.size() <= 200);
        Set<String> prior = new HashSet<>();
        int failures = 0;
        for (Entry entry : entries) {
            require(entry != null && entry.id() != null && IDENTIFIER.matcher(entry.id()).matches());
            requireCoordinate(entry.coordinate());
            if (entry.source() != null) {
                requireCoordinate(entry.source());
                require(entry.source().startsWith("software:") && (entry.coordinate().startsWith("runtime:")
                        || entry.coordinate().startsWith("tool:")));
            }
            require(entry.version() != null && VERSION.matcher(entry.version()).matches());
            // A dependency must precede its consumer. This rejects both dangling references and cycles.
            require(entry.needs() != null && entry.needs().size() <= 100 && prior.containsAll(entry.needs()));
            require(new HashSet<>(entry.needs()).size() == entry.needs().size() && prior.add(entry.id()));
            if (entry.failure() != null) {
                require(++failures == 1);
            }
        }
        if ("use".equals(action)) {
            require(entries.size() == 1 && !entries.getFirst().applied() && failures == 0);
        }
        this.organizationId = organizationId;
        this.membershipId = membershipId;
        this.reportId = reportId;
        this.deploymentId = deploymentId;
        this.action = action;
        this.entries = entries.stream().map(entry -> new Entry(entry.id(), entry.coordinate(), entry.version(),
                List.copyOf(entry.needs()), entry.source(), entry.applied(), entry.failure())).toList();
        this.recordedAt = recordedAt;
    }

    public static void requireCoordinate(String coordinate) {
        require(coordinate != null && coordinate.length() <= 256 && !coordinate.endsWith(".")
                && COORDINATE.matcher(coordinate).matches());
    }

    private static void require(boolean valid) {
        if (!valid) {
            throw new DomainBadRequestException("error.feedback.report.invalid");
        }
    }

    public void requireReplay(DeploymentReport other) {
        if (!organizationId.equals(other.organizationId) || !membershipId.equals(other.membershipId)
                || !deploymentId.equals(other.deploymentId) || !reportId.equals(other.reportId)
                || !action.equals(other.action) || !entries.equals(other.entries)) {
            throw new DomainConflictException("error.request.conflict");
        }
    }

    public String getReportId() { return reportId; }
    public String getAction() { return action; }
    public List<Entry> getEntries() { return entries; }
    public Instant getRecordedAt() { return recordedAt; }
    public Installation installation() { return new Installation(membershipId, deploymentId); }
    public boolean isUse() { return "use".equals(action); }
    public boolean failed() { return entries.stream().anyMatch(entry -> entry.failure() != null); }
}
