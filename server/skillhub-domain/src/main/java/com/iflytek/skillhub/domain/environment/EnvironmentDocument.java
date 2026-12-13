package com.iflytek.skillhub.domain.environment;

import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.util.List;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** An assignment or profile. Membership-bound keys use the membership ID, never the account ID. */
@Entity
@Table(name = "organization_environment")
public class EnvironmentDocument {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "organization_id", length = 64, nullable = false)
    private String organizationId;

    @Enumerated(EnumType.STRING)
    @Column(length = 32, nullable = false)
    private EnvironmentLayer layer;

    @Column(name = "scope_key", length = 256, nullable = false)
    private String scopeKey;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb", nullable = false)
    private List<EnvironmentRule> resources = List.of();

    @Column(name = "position_key", length = 64)
    private String positionKey;

    @Column(name = "membership_revision")
    private Long membershipRevision;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb", nullable = false)
    private List<String> projects = List.of();

    @Version
    private long version;

    protected EnvironmentDocument() {
    }

    EnvironmentDocument(String organizationId, EnvironmentLayer layer, String scopeKey) {
        this.organizationId = organizationId;
        this.layer = layer;
        this.scopeKey = scopeKey;
    }

    void update(Long revision, List<EnvironmentRule> rules, String position, List<String> projects) {
        if (revision == null || revision != revision()) {
            throw new DomainConflictException("error.environment.stale");
        }
        this.resources = List.copyOf(rules);
        this.positionKey = position;
        this.projects = List.copyOf(projects);
    }

    void bindMembership(long authorityVersion) {
        this.membershipRevision = authorityVersion;
    }

    public long revision() { return id == null ? 0 : version + 1; }
    public Long getId() { return id; }
    public String getScopeKey() { return scopeKey; }
    public EnvironmentLayer getLayer() { return layer; }
    public List<EnvironmentRule> getResources() { return resources; }
    public String getPositionKey() { return positionKey; }
    public List<String> getProjects() { return projects; }
}
