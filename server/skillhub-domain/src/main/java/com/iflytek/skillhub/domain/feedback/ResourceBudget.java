package com.iflytek.skillhub.domain.feedback;

import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

/** A reporting allowance per deployment. It never grants or revokes resource access. */
@Entity
@Table(name = "organization_resource_budget")
public class ResourceBudget {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "organization_id", nullable = false, length = 64)
    private String organizationId;

    @Column(nullable = false, length = 256)
    private String coordinate;

    @Column(nullable = false, length = 80)
    private String license;

    @Column(nullable = false)
    private int seats;

    @Column(name = "cost_center", nullable = false, length = 64)
    private String costCenter;

    @Column(nullable = false, length = 3)
    private String currency;

    @Column(name = "unit_cost_minor", nullable = false)
    private long unitCostMinor;

    @Version
    @Column(nullable = false)
    private long revision;

    public record Terms(String coordinate, String license, int seats, String costCenter,
                        String currency, long unitCostMinor, long revision) {
    }

    protected ResourceBudget() {
    }

    public ResourceBudget(String organizationId, String coordinate) {
        DeploymentReport.requireCoordinate(coordinate);
        this.organizationId = organizationId;
        this.coordinate = coordinate;
    }

    public void replace(Terms terms) {
        if (terms.revision() != publicRevision()) {
            throw new DomainConflictException("error.request.conflict");
        }
        if (!coordinate.equals(terms.coordinate()) || terms.license() == null
                || !terms.license().matches("[A-Za-z0-9][A-Za-z0-9_.+ -]{0,79}")
                || terms.costCenter() == null || !terms.costCenter().matches("[A-Za-z0-9_-]{1,64}")
                || terms.currency() == null || !terms.currency().matches("[A-Z]{3}")
                || terms.seats() < 0 || terms.unitCostMinor() < 0 || terms.unitCostMinor() > 1_000_000_000L) {
            throw new DomainBadRequestException("error.feedback.budget.invalid");
        }
        license = terms.license();
        seats = terms.seats();
        costCenter = terms.costCenter();
        currency = terms.currency();
        unitCostMinor = terms.unitCostMinor();
    }

    public Terms terms() {
        return new Terms(coordinate, license, seats, costCenter, currency, unitCostMinor, publicRevision());
    }

    private long publicRevision() {
        // Revision zero means create-only. Hibernate starts the persisted version at zero.
        return id == null ? 0 : revision + 1;
    }
}
