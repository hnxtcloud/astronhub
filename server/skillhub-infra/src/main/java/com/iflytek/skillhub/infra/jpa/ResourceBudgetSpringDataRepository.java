package com.iflytek.skillhub.infra.jpa;

import com.iflytek.skillhub.domain.feedback.ResourceBudget;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

interface ResourceBudgetSpringDataRepository extends JpaRepository<ResourceBudget, Long> {

    Optional<ResourceBudget> findByOrganizationIdAndCoordinate(String organizationId, String coordinate);

    List<ResourceBudget> findByOrganizationIdOrderByCoordinate(String organizationId, Pageable pageable);
}
