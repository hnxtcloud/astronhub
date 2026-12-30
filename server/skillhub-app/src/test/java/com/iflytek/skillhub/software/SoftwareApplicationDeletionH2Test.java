package com.iflytek.skillhub.software;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.domain.software.*;
import com.iflytek.skillhub.domain.software.service.SoftwareApplicationService;
import com.iflytek.skillhub.repository.SoftwareCatalogQueryRepository;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.SoftwareApplicationDeletionService;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class SoftwareApplicationDeletionH2Test {
    private static final AuditRequestContext CONTEXT = new AuditRequestContext("127.0.0.1", "test");
    @Autowired SoftwareApplicationService service;
    @Autowired SoftwareApplicationDeletionService deletions;
    @Autowired SoftwareApplicationRepository applications;
    @Autowired SoftwareCatalogQueryRepository catalog;
    @Autowired EntityManager entities;

    @Test
    void exactManagementAndDeletionKeepTheSimilarlyNamedAppAndReleaseTheSlug() {
        var keep = service.create("baize", "Baize setup", "description", null, null, "admin");
        service.updateProfile(keep.getId(), " Baize ", "description", null, null, "admin");
        var wrong = service.create("baize-harness", "Baize", null, null, null, "admin");
        wrong.publish();
        var page = PageRequest.of(0, 20);
        assertThat(catalog.searchAppsForAdmin(null, "baize", null, null, page).getTotalElements()).isEqualTo(2);
        var exact = catalog.searchAppsForAdmin(keep.getId(), null, null, null, page);
        assertThat(exact.getTotalElements()).isEqualTo(1);
        assertThat(exact.getContent().getFirst().slug()).isEqualTo("baize");
        assertThat(exact.getContent().getFirst().name()).isEqualTo("Baize");

        var release = new SoftwareRelease(wrong.getId(), "1.0", null, "admin");
        entities.persist(release);
        var installer = new SoftwarePackageRevision(release.getId(), wrong.getId(), 1, SoftwareTargetOs.WINDOWS,
                SoftwareTargetArch.X86_64, null, null, SoftwarePackageFormat.ZIP, "1.0", null, "baize.zip",
                "a".repeat(64), 100, "test/baize.zip", "admin");
        installer.publish();
        entities.persist(installer);
        var snapshot = new SoftwareUpdateRelease(wrong.getId(), release.getId(), "1.0.0", "v1.0.0",
                "WINDOWS", "X86_64", "stable", "default", "ELECTRON", null, null, "admin");
        entities.persist(snapshot);
        var linked = new SoftwareReleaseAsset(snapshot.getId(), "baize.zip", "INSTALLER", installer.getId(),
                "test/baize.zip", 100, "a".repeat(64), "b".repeat(88));
        var metadata = new SoftwareReleaseAsset(snapshot.getId(), "latest.yml", "METADATA", null,
                "test/latest.yml", 42, "c".repeat(64), "d".repeat(88));
        entities.persist(linked);
        entities.persist(metadata);
        snapshot.publish(java.util.List.of(linked, metadata), "admin");
        var channel = new SoftwareUpdateChannel(wrong.getId(), "stable");
        channel.configure("apps/baize-harness", "WINDOWS", "X86_64", "stable", "default", snapshot.getId());
        entities.persist(channel);
        var upload = new SoftwareAssetUpload(snapshot.getId(), "admin", "latest.yml", "METADATA",
                "test/latest.yml", 42, Instant.now());
        upload.complete();
        entities.persist(upload);
        entities.flush();
        entities.clear();

        deletions.deleteApp(wrong.getId(), wrong.getSlug(), "admin", CONTEXT);
        entities.flush();
        entities.clear();
        assertThat(applications.findById(wrong.getId())).isEmpty();
        assertThat(applications.findLockedById(wrong.getId())).isEmpty();
        assertThat(applications.findBySlug(wrong.getSlug())).isEmpty();
        assertThat(catalog.searchAppsForAdmin(null, "baize", null, null, page).getTotalElements()).isEqualTo(1);
        assertThat(applications.findById(keep.getId())).isPresent();
        assertThat(entities.find(SoftwarePackageRevision.class, installer.getId()).getStatus())
                .isEqualTo(SoftwarePackageStatus.DELETING);
        assertThat(entities.find(SoftwarePackageDeletion.class, installer.getId())).isNotNull();
        assertThat(entities.find(SoftwareUpdateChannel.class, channel.getId())).isNull();
        assertThat(entities.find(SoftwareUpdateRelease.class, snapshot.getId())).isNull();
        assertThat(entities.find(SoftwareReleaseAsset.class, metadata.getId())).isNull();
        assertThat(entities.find(SoftwareAssetUpload.class, upload.getId()).getState()).isEqualTo("DELETE_USED");
        assertThat(service.create(wrong.getSlug(), "Retry", null, null, null, "admin").getId())
                .isNotEqualTo(wrong.getId());
        assertThatThrownBy(() -> service.restore(wrong.getId())).isInstanceOf(DomainNotFoundException.class);
    }

    @Test
    void wrongSlugCannotDeleteSimilarApp() {
        var app = service.create("baize-harness", "Baize", null, null, null, "admin");
        assertThatThrownBy(() -> deletions.deleteApp(app.getId(), "baize", "admin", CONTEXT))
                .isInstanceOf(DomainBadRequestException.class);
        assertThat(applications.findLockedById(app.getId())).isPresent();
    }

    @Test
    void activeUploadBlocksDeletion() {
        var app = service.create("baize", "Baize", null, null, null, "admin");
        var release = new SoftwareRelease(app.getId(), "1.0", null, "admin");
        entities.persist(release);
        entities.persist(new SoftwareUploadSession(release.getId(), app.getId(), "admin", "baize.zip",
                SoftwarePackageFormat.ZIP, SoftwareTargetOs.WINDOWS, SoftwareTargetArch.X86_64,
                null, null, "1.0", 100, 100, 1, 30, 100, "test/active", Instant.now()));
        assertThatThrownBy(() -> deletions.deleteApp(app.getId(), "baize", "admin", CONTEXT))
                .isInstanceOf(DomainConflictException.class);
        assertThat(applications.findLockedById(app.getId())).isPresent();
    }
}
