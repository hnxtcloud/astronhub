package com.iflytek.skillhub.repository;

import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.dto.software.SoftwarePackageResponse;
import com.iflytek.skillhub.dto.software.SoftwareRecommendationResponse;

/** Shared package and recommendation projection for administrator and portal views. */
public final class SoftwarePresentationMapper {
    private SoftwarePresentationMapper() { }
    public static SoftwarePackageResponse toPackage(SoftwarePackageRevision revision) {
        return new SoftwarePackageResponse(revision.getId(), revision.getRevisionNo(),
                revision.getStatus().name(), revision.getTargetOs().name(), revision.getTargetArch().name(),
                revision.getTargetDistro(), revision.getFormat().name(),
                revision.getOriginalFullVersion(), revision.getFileName(), revision.getByteSize(),
                revision.getSha256(), revision.getApplicabilityNote(), revision.getConfirmedBy(),
                revision.getConfirmedAt(), revision.getPublishedAt());
    }

    public static SoftwareRecommendationResponse toRecommendation(
            com.iflytek.skillhub.domain.software.SoftwareRecommendation recommendation) {
        return new SoftwareRecommendationResponse(recommendation.getId(),
                recommendation.getPackageRevisionId(), recommendation.getTargetOs().name(),
                recommendation.getTargetArch().name(), recommendation.getTargetDistro(),
                recommendation.getFormat().name(), recommendation.getNote(),
                recommendation.getCreatedAt());
    }
}
