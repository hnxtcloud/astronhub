package com.iflytek.skillhub.software;
import com.iflytek.skillhub.domain.software.service.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.iflytek.skillhub.domain.software.*;
import com.iflytek.skillhub.dto.AuditLogItemResponse;
import com.iflytek.skillhub.dto.software.SoftwareUploadSessionCreateRequest;
import com.iflytek.skillhub.service.AdminAuditLogAppService;
import com.iflytek.skillhub.service.SoftwareUploadAppService;
import com.iflytek.skillhub.service.SoftwareDownloadAppService;
import java.io.ByteArrayInputStream;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/** Public transfer and administrator audit-query seams; real database transactions and local bytes. */
@SpringBootTest(properties = {
    "skillhub.software.storage.temp-dir=./target/sw-audit-tmp",
    "skillhub.storage.local.base-path=./target/sw-audit-base"
})
@ActiveProfiles("test")
class SoftwareTransferAuditIntegrationTest {
    @Autowired SoftwareUploadAppService uploads;
    @Autowired com.iflytek.skillhub.service.SoftwareUploadReclamationService reclamation;
    @Autowired SoftwareDownloadAppService downloads;
    @Autowired SoftwarePackageRevisionRepository packages;
    @Autowired SoftwareQuotaService quota;
    @Autowired AdminAuditLogAppService audit;
    @Autowired RequestIdAccessor requestIds;
    @Autowired SoftwareApplicationRepository applications;
    @Autowired SoftwareReleaseRepository releases;
    @Autowired SoftwarePolicyStateRepository policyState;
    @Autowired SoftwarePolicyRevisionRepository policies;
    @Autowired SoftwareStorageAccountRepository accounts;
    @Autowired TransactionTemplate tx;
    @Autowired JdbcTemplate jdbc;

    @Test
    void uploadAdmissionIsVisibleInPersistentAuditWithActorAndRequest() {
        Long release = seedRelease();
        String actor = "upload-audit-" + release;
        var request = new MockHttpServletRequest();
        request.setRemoteAddr("192.0.2.14");
        request.addHeader("User-Agent", "audit-browser");
        request.addHeader("Authorization", "Bearer must-not-appear-in-audit");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        try (var scope = requestIds.open("upload-audit-request")) {
            var session = uploads.createSession(request(release), actor);
            assertThat(events(actor, "software.upload.create")).singleElement().satisfies(event -> {
                assertThat(event.resourceType()).isEqualTo("SOFTWARE_UPLOAD");
                assertThat(event.resourceId()).isEqualTo(session.id().toString());
                assertThat(event.requestId()).isEqualTo("upload-audit-request");
                assertThat(event.userId()).isEqualTo(actor);
                assertThat(event.ipAddress()).isEqualTo("192.0.2.14");
                assertThat(event.timestamp()).isNotNull();
                assertThat(detail(event).get("byteSize").asInt()).isEqualTo(4);
                assertThat(event.details()).doesNotContain("must-not-appear-in-audit");
            });
        } finally {
            RequestContextHolder.resetRequestAttributes();
        }
    }

    private List<AuditLogItemResponse> events(String actor, String action) {
        return audit.listAuditLogs(0, 100, actor, action, null, null, null, null, null, null).items();
    }

    private com.fasterxml.jackson.databind.JsonNode detail(AuditLogItemResponse event) {
        try {
            var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
            var node = mapper.readTree(event.details());
            // H2's JSON column serializes entity-bound JSON as a textual JSON document.
            return node.isTextual() ? mapper.readTree(node.asText()) : node;
        } catch (java.io.IOException exception) {
            throw new AssertionError("Audit detail must be valid JSON", exception);
        }
    }

    @Test
    void completionCancelAndLogicalDownloadsAreAuditedWithoutReplayOrRangeDuplicates() throws Exception {
        Long release = seedRelease();
        String actor = "lifecycle-audit-" + release;
        var session = uploads.createSession(request(release), actor);
        byte[] bytes = {1, 2, 3, 4};
        uploads.putChunk(session.id(), 1, 4, new ByteArrayInputStream(bytes), actor);
        uploads.putChunk(session.id(), 1, 4, new ByteArrayInputStream(bytes), actor);
        var completed = uploads.complete(session.id(), actor);
        uploads.complete(session.id(), actor);
        assertThat(events(actor, "software.upload.complete")).singleElement().satisfies(event ->
            assertThat(event.resourceId()).isEqualTo(session.id().toString()));

        var cancelled = uploads.createSession(request(release), actor);
        uploads.cancel(cancelled.id(), actor);
        assertThatThrownBy(() -> uploads.cancel(cancelled.id(), actor)).isInstanceOf(RuntimeException.class);
        assertThat(events(actor, "software.upload.cancel")).singleElement().satisfies(event ->
            assertThat(event.resourceId()).isEqualTo(cancelled.id().toString()));

        // Fixture publishes a package; inspection/publication behavior has its own acceptance suite.
        tx.executeWithoutResult(status -> {
            var revision = packages.findById(completed.packageRevisionId()).orElseThrow();
            revision.confirm(actor);
            revision.publish();
            packages.save(revision);
        });
        String reader = "reader-audit-" + release;
        var first = downloads.createSession(completed.packageRevisionId(), reader);
        var target = downloads.open(first.sessionId(), reader);
        try (var stream = downloads.openRange(target, 0, 2)) {
            assertThat(stream.readAllBytes()).containsExactly((byte) 1, (byte) 2);
        }
        target = downloads.open(first.sessionId(), reader);
        try (var stream = downloads.openRange(target, 2, 2)) {
            assertThat(stream.readAllBytes()).containsExactly((byte) 3, (byte) 4);
        }
        assertThat(events(reader, "software.download.start")).hasSize(1);
        Long appId = target.revision().getApplicationId();
        assertThat(applications.findById(appId).orElseThrow().getDownloadCount()).isEqualTo(1L);
        Runnable start = () -> downloads.createSession(completed.packageRevisionId(), reader);
        CompletableFuture.allOf(CompletableFuture.runAsync(start), CompletableFuture.runAsync(start))
                .get(10, TimeUnit.SECONDS);
        assertThat(applications.findById(appId).orElseThrow().getDownloadCount()).isEqualTo(3L);
        assertThat(events(reader, "software.download.start")).hasSize(3).allSatisfy(event -> {
            assertThat(event.resourceType()).isEqualTo("SOFTWARE_PACKAGE");
            assertThat(event.resourceId()).isEqualTo(completed.packageRevisionId().toString());
        });
    }

    private SoftwareUploadSessionCreateRequest request(Long release) {
        return new SoftwareUploadSessionCreateRequest(release, "tool.zip", "ZIP", "LINUX", "X86_64",
                null, "Manual package", "1.0", 4);
    }

    @Test
    void rejectedAuditInsertRollsBackLogicalTransferAndCanBeRetried() {
        Long release = seedRelease();
        String actor = "audit-fault-" + release;
        long originalBytes = tx.execute(status -> quota.totalCommittedBytes());
        rejectAudit("software.upload.create", actor, () -> uploads.createSession(request(release), actor));
        assertThat(tx.<Long>execute(status -> quota.totalCommittedBytes())).isEqualTo(originalBytes + 4);
        Long orphan = jdbc.queryForObject("select id from software_upload_session where owner_user_id = ?", Long.class, actor);
        reclamation.reclaimIdle(orphan, java.time.Instant.now().plusSeconds(172800));
        assertThat(tx.<Long>execute(status -> quota.totalCommittedBytes())).isEqualTo(originalBytes);
        assertThat(events(actor, "software.upload.create")).isEmpty();

        var session = uploads.createSession(request(release), actor);
        uploads.putChunk(session.id(), 1, 4, new ByteArrayInputStream(new byte[]{5, 6, 7, 8}), actor);
        rejectAudit("software.upload.complete", actor, () -> uploads.complete(session.id(), actor));
        assertThat(uploads.progress(session.id(), actor).status()).isEqualTo("COMPLETING");
        assertThat(events(actor, "software.upload.complete")).isEmpty();
        var completed = uploads.complete(session.id(), actor);
        assertThat(events(actor, "software.upload.complete")).hasSize(1);
        assertThat(completed.byteSize()).isEqualTo(4);
        assertThat(completed.sha256()).isEqualTo("55e5509f8052998294266ee5b50cb592938191fb5d67f73cac2e60b0276b1bdd");

        var cancellation = uploads.createSession(request(release), actor);
        rejectAudit("software.upload.cancel", actor, () -> uploads.cancel(cancellation.id(), actor));
        assertThat(uploads.progress(cancellation.id(), actor).status()).isEqualTo("ACTIVE");
        assertThat(events(actor, "software.upload.cancel")).isEmpty();
        uploads.cancel(cancellation.id(), actor);
        assertThat(tx.<Long>execute(status -> quota.totalCommittedBytes())).isEqualTo(originalBytes + 4);

        // Unpublished package rejection must not produce a successful download audit either.
        assertThatThrownBy(() -> downloads.createSession(completed.packageRevisionId(), actor))
                .isInstanceOf(RuntimeException.class);
        assertThat(events(actor, "software.download.start")).isEmpty();
        tx.executeWithoutResult(status -> {
            var revision = packages.findById(completed.packageRevisionId()).orElseThrow();
            revision.confirm(actor);
            revision.publish();
            packages.save(revision);
        });
        rejectAudit("software.download.start", actor,
                () -> downloads.createSession(completed.packageRevisionId(), actor));
        assertThat(events(actor, "software.download.start")).isEmpty();
        Long appId = packages.findApplicationIdById(completed.packageRevisionId()).orElseThrow();
        assertThat(applications.findById(appId).orElseThrow().getDownloadCount()).isZero();
        downloads.createSession(completed.packageRevisionId(), actor);
        assertThat(events(actor, "software.download.start")).hasSize(1);
        assertThat(applications.findById(appId).orElseThrow().getDownloadCount()).isEqualTo(1L);
    }

    private void rejectAudit(String action, String actor, Runnable operation) {
        // Database fault fixture: the real audit INSERT fails, not a mocked business collaborator.
        jdbc.execute("ALTER TABLE audit_log ADD CONSTRAINT test_reject_transfer_audit CHECK "
                + "(NOT (action = '" + action + "' AND actor_user_id = '" + actor + "'))");
        try {
            assertThatThrownBy(operation::run).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        } finally {
            jdbc.execute("ALTER TABLE audit_log DROP CONSTRAINT test_reject_transfer_audit");
        }
    }

    private Long seedRelease() {
        return tx.execute(status -> {
            if (policyState.findSingleton().isEmpty()) {
                String config = SoftwarePolicyConfigJson.toJson(SoftwarePolicyConfig.defaults());
                jdbc.update("INSERT INTO software_policy_revision "
                    + "(revision, schema_version, config, changed_by, change_reason, created_at) "
                    + "VALUES (1, 1, '" + config + "' FORMAT JSON, 'system', 'audit test seed', CURRENT_TIMESTAMP)");
                policyState.save(new SoftwarePolicyState(policies.findById(1L).orElseThrow().getId()));
            }
            if (accounts.findSingleton().isEmpty()) accounts.save(new SoftwareStorageAccount(0, 0));
            var app = applications.save(new SoftwareApplication("audit-app-" + System.nanoTime(),
                "Audit Test", "desc", null, null, "admin"));
            app.publish();
            return releases.save(new SoftwareRelease(app.getId(), "1.0", "notes", "admin")).getId();
        });
    }
}
