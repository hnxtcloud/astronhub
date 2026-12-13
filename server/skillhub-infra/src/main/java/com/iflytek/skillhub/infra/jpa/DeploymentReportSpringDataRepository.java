package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.feedback.DeploymentReport;
import jakarta.persistence.QueryHint;
import java.time.Instant;
import java.util.Optional;
import java.util.stream.Stream;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.QueryHints;

interface DeploymentReportSpringDataRepository extends JpaRepository<DeploymentReport, Long> {

    Optional<DeploymentReport> findByOrganizationIdAndMembershipIdAndReportId(
            String organizationId, String membershipId, String reportId);

    @QueryHints(@QueryHint(name = "org.hibernate.fetchSize", value = "64"))
    Stream<DeploymentReport> streamByOrganizationIdAndRecordedAtGreaterThanEqualOrderByRecordedAtDescIdDesc(
            String organizationId, Instant since);
}
