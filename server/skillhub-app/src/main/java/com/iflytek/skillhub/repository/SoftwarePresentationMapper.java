package com.iflytek.skillhub.repository;

import com.iflytek.skillhub.domain.software.SoftwareApplication;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.dto.software.SoftwareAppAdminSummaryResponse;
import com.iflytek.skillhub.dto.software.SoftwarePackageResponse;
import com.iflytek.skillhub.dto.software.SoftwareRecommendationResponse;

/** Shared package and recommendation projection for administrator and portal views. */
public final class SoftwarePresentationMapper {
    private SoftwarePresentationMapper() { }

    public static SoftwareAppAdminSummaryResponse toAdminSummary(SoftwareApplication app, String categoryName) {
        return new SoftwareAppAdminSummaryResponse(
                app.getId(), app.getSlug(), app.getName(), app.getDescription(), app.getIconObjectKey(), app.getIconVersion(),
                app.getCategoryCode(), categoryName, app.getStatus().name(), app.isGuestAccessEnabled(),
                app.getCliCommand(), app.getCreatedAt(), app.getUpdatedAt());
    }

    public static SoftwarePackageResponse toPackage(SoftwarePackageRevision revision) {
        return toPackage(revision, true);
    }

    public static SoftwarePackageResponse toPackage(SoftwarePackageRevision revision, boolean includeConfirmation) {
        var modes = switch (revision.getFormat()) {
            case EXE -> revision.getInstaller() == null ? java.util.List.of("download-only")
                    : "portable".equals(revision.getInstaller()) ? java.util.List.of("download-only", "unattended")
                    : java.util.List.of("download-only", "unattended", "interactive");
            case MSI -> java.util.List.of("download-only", "unattended", "interactive");
            default -> java.util.List.of("download-only", "unattended");
        };
        return new SoftwarePackageResponse(revision.getId(), revision.getRevisionNo(),
                revision.getStatus().name(), revision.getTargetOs().name(), revision.getTargetArch().name(),
                revision.getTargetDistro(), revision.getFormat().name(),
                revision.getOriginalFullVersion(), revision.getFileName(), revision.getByteSize(),
                revision.getSha256(), revision.getApplicabilityNote(),
                includeConfirmation ? revision.getConfirmedBy() : null,
                includeConfirmation ? revision.getConfirmedAt() : null, revision.getPublishedAt(),
                revision.getInstaller(), revision.getProductKey(), modes);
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
