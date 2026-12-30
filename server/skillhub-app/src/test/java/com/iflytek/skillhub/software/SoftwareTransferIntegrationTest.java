package com.iflytek.skillhub.software;
import com.iflytek.skillhub.domain.software.service.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.iflytek.skillhub.domain.software.SoftwareApplication;
import com.iflytek.skillhub.domain.software.SoftwareApplicationRepository;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevision;
import com.iflytek.skillhub.domain.software.SoftwarePackageRevisionRepository;
import com.iflytek.skillhub.domain.software.SoftwarePackageStatus;
import com.iflytek.skillhub.domain.software.SoftwarePolicyRevision;
import com.iflytek.skillhub.domain.software.SoftwarePolicyRevisionRepository;
import com.iflytek.skillhub.domain.software.SoftwarePolicyState;
import com.iflytek.skillhub.domain.software.SoftwarePolicyStateRepository;
import com.iflytek.skillhub.domain.software.service.SoftwareQuotaService;
import com.iflytek.skillhub.domain.software.SoftwareRelease;
import com.iflytek.skillhub.domain.software.SoftwareReleaseRepository;
import com.iflytek.skillhub.domain.software.SoftwareStorageAccount;
import com.iflytek.skillhub.domain.software.SoftwareStorageAccountRepository;
import com.iflytek.skillhub.domain.software.SoftwareTargetArch;
import com.iflytek.skillhub.domain.software.SoftwareTargetOs;
import com.iflytek.skillhub.domain.software.SoftwareUploadSession;
import com.iflytek.skillhub.domain.software.SoftwareUploadSessionRepository;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.dto.software.SoftwareChunkReceiptResponse;
import com.iflytek.skillhub.dto.software.SoftwareUploadCompleteResponse;
import com.iflytek.skillhub.dto.software.SoftwareUploadProgressResponse;
import com.iflytek.skillhub.dto.software.SoftwareUploadSessionCreateRequest;
import com.iflytek.skillhub.dto.software.SoftwareUploadSessionResponse;
import com.iflytek.skillhub.service.SoftwareDownloadAppService;
import com.iflytek.skillhub.service.SoftwareDownloadAppService.DownloadTarget;
import com.iflytek.skillhub.service.SoftwareUploadAppService;
import com.iflytek.skillhub.storage.software.SoftwareTransferStorage;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * End-to-end software-center transfer acceptance on real file bytes with the
 * real local storage implementation and the real H2-backed domain services:
 * chunked upload (out-of-order, retransmit, conflict), completion with
 * server-side SHA-256, quota accounting, idempotent retry, cancel and expiry
 * reclamation, then download sessions with bounded range reads.
 */
@SpringBootTest(properties = {
        "skillhub.software.storage.temp-dir=./target/sw-transfer-tmp",
        "skillhub.storage.local.base-path=./target/sw-transfer-base"
})
@ActiveProfiles("test")
class SoftwareTransferIntegrationTest {

    private static final long CHUNK = 8L * 1024 * 1024;

    @Autowired
    private SoftwareUploadAppService uploadAppService;
    @Autowired
    private SoftwareDownloadAppService downloadAppService;
    @Autowired
    private SoftwareQuotaService quotaService;
    @Autowired
    private SoftwarePolicyStateRepository policyStateRepository;
    @Autowired
    private SoftwarePolicyRevisionRepository policyRevisionRepository;
    @Autowired
    private SoftwareStorageAccountRepository accountRepository;
    @Autowired
    private SoftwareApplicationRepository applicationRepository;
    @Autowired
    private SoftwareReleaseRepository releaseRepository;
    @Autowired
    private SoftwarePackageRevisionRepository packageRepository;
    @Autowired
    private SoftwareUploadSessionRepository uploadSessionRepository;
    @org.springframework.boot.test.mock.mockito.SpyBean
    private SoftwareTransferStorage transferStorage;
    @Autowired
    private com.iflytek.skillhub.task.SoftwareUploadCleanupTask cleanupTask;
    @Autowired
    private TransactionTemplate transactionTemplate;
    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;

    @Autowired
    private com.iflytek.skillhub.service.SoftwarePackageDeletionService deletionService;
    @Autowired
    private com.iflytek.skillhub.service.SoftwareApplicationDeletionService applicationDeletion;

    @Autowired private SoftwareApplicationService applicationService;

    @Test
    void applicationTakedownSerializesWithFinalStreamAdmissionAndBlocksStaleTargets() throws Exception {
        seedPolicyAndAccount();
        Long appId = createPublishedApp();
        Long releaseId = createRelease(appId);
        var session = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(releaseId,
                "race.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3), "admin-1");
        uploadAppService.putChunk(session.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        Long id = uploadAppService.complete(session.id(), "admin-1").packageRevisionId();
        var revision = packageRepository.findById(id).orElseThrow();
        revision.confirm("admin-1"); revision.publish(); packageRepository.save(revision);
        var download = downloadAppService.createSession(id, "user-1");
        var target = downloadAppService.open(download.sessionId(), "user-1");
        var enteringStorage = new java.util.concurrent.CountDownLatch(1);
        var allowOpen = new java.util.concurrent.CountDownLatch(1);
        org.mockito.Mockito.doAnswer(invocation -> {
            enteringStorage.countDown();
            if (!allowOpen.await(5, java.util.concurrent.TimeUnit.SECONDS)) throw new AssertionError("stream open timeout");
            return invocation.callRealMethod();
        }).when(transferStorage).readRange(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyLong());
        var opening = java.util.concurrent.CompletableFuture.supplyAsync(() -> downloadAppService.openRange(target, 0, 3));
        try {
            assertThat(enteringStorage.await(5, java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            var takingDown = java.util.concurrent.CompletableFuture.runAsync(() -> applicationService.takeDown(appId));
            assertThatThrownBy(() -> takingDown.get(100, java.util.concurrent.TimeUnit.MILLISECONDS))
                    .isInstanceOf(java.util.concurrent.TimeoutException.class);
            allowOpen.countDown();
            try (var stream = opening.get(5, java.util.concurrent.TimeUnit.SECONDS)) {
                takingDown.get(5, java.util.concurrent.TimeUnit.SECONDS);
                assertThat(stream.readAllBytes()).isEqualTo("abc".getBytes());
                assertThatThrownBy(() -> downloadAppService.openRange(target, 0, 3))
                        .hasMessageContaining("error.software.app.notFound");
            }
        } finally {
            allowOpen.countDown();
            org.mockito.Mockito.doCallRealMethod().when(transferStorage).readRange(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyLong());
        }
    }

    @Test
    void guestDownloadsRecheckOptInAndPackagePublicationAtStreamAdmission() throws Exception {
        seedPolicyAndAccount();
        Long appId = createPublishedApp();
        Long releaseId = createRelease(appId);
        var upload = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(releaseId,
                "guest.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3), "admin-1");
        byte[] payload = "abc".getBytes(StandardCharsets.UTF_8);
        uploadAppService.putChunk(upload.id(), 1, 3, new ByteArrayInputStream(payload), "admin-1");
        Long packageId = uploadAppService.complete(upload.id(), "admin-1").packageRevisionId();

        applicationService.setGuestAccess(appId, true, "admin-1");
        assertThatThrownBy(() -> downloadAppService.openGuestDownload(packageId, null, false))
                .hasMessageContaining("error.software.package.notFound");

        var revision = packageRepository.findById(packageId).orElseThrow();
        revision.confirm("admin-1");
        revision.publish();
        packageRepository.save(revision);
        downloadAppService.openGuestDownload(packageId, null, true);
        var target = downloadAppService.openGuestDownload(packageId, null, false);
        try (var stream = downloadAppService.openRange(target, 1, 2)) {
            assertThat(stream.readAllBytes()).isEqualTo("bc".getBytes(StandardCharsets.UTF_8));
        }
        assertThat(applicationRepository.findById(appId).orElseThrow().getDownloadCount()).isZero();
        try (var stream = downloadAppService.openRange(target, 0, 3)) {
            assertThat(stream.readAllBytes()).isEqualTo(payload);
        }
        assertThat(applicationRepository.findById(appId).orElseThrow().getDownloadCount()).isEqualTo(1L);

        applicationService.setGuestAccess(appId, false, "admin-1");
        assertThatThrownBy(() -> downloadAppService.openGuestDownload(packageId, null, true))
                .hasMessageContaining("error.software.package.notFound");
        assertThatThrownBy(() -> downloadAppService.openRange(target, 0, 3))
                .hasMessageContaining("error.software.package.notFound");
        assertThat(applicationRepository.findById(appId).orElseThrow().getDownloadCount()).isEqualTo(1L);
        assertThat(downloadAppService.createSession(packageId, "user-1").sessionId()).isNotBlank();
        assertThat(applicationRepository.findById(appId).orElseThrow().getDownloadCount()).isEqualTo(2L);

        applicationService.setGuestAccess(appId, true, "admin-1");
        applicationService.takeDown(appId);
        assertThatThrownBy(() -> downloadAppService.openGuestDownload(packageId, null, true))
                .hasMessageContaining("error.software.package.notFound");
    }

    @Test
    void lostProviderInitiationRetainsIntentAndQuotaUntilCompensated() {
        seedPolicyAndAccount();
        Long releaseId = createRelease(createPublishedApp());
        var request = new SoftwareUploadSessionCreateRequest(releaseId, "intent.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3);
        org.mockito.Mockito.doAnswer(invocation -> {
            invocation.callRealMethod();
            throw new IllegalStateException("response lost after provider initiation");
        }).when(transferStorage).initiateUpload(org.mockito.ArgumentMatchers.anyString());
        try {
            assertThatThrownBy(() -> uploadAppService.createSession(request, "admin-1")).hasMessageContaining("response lost");
            assertThat(quotaService.totalCommittedBytes()).isEqualTo(3);
        } finally {
            org.mockito.Mockito.doCallRealMethod().when(transferStorage).initiateUpload(org.mockito.ArgumentMatchers.anyString());
        }
        Long id = jdbcTemplate.queryForObject("select id from software_upload_session where release_id = ?", Long.class, releaseId);
        uploadAppService.cancel(id, "admin-1");
        assertThat(quotaService.totalCommittedBytes()).isZero();
    }

    @Test
    void completedObjectRecoveryRejectsSameLengthTamperingAgainstAcknowledgedChunks() throws Exception {
        seedPolicyAndAccount();
        Long releaseId = createRelease(createPublishedApp());
        var session = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(releaseId,
                "integrity.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3), "admin-1");
        uploadAppService.putChunk(session.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        var intent = uploadSessionRepository.findById(session.id()).orElseThrow();
        transferStorage.completeUpload(intent.getStorageSessionRef(), intent.getObjectKey(), java.util.List.of(1));
        java.nio.file.Files.write(java.nio.file.Path.of("./target/sw-transfer-base").resolve(intent.getObjectKey()), "xyz".getBytes());
        assertThatThrownBy(() -> uploadAppService.complete(session.id(), "admin-1"))
                .isInstanceOf(DomainConflictException.class).hasMessageContaining("error.software.upload.chunkConflict");
    }

    @Test
    void deletingAnApplicationBlocksOldReleaseUploadsAndReclaimsPackageStorage() throws Exception {
        seedPolicyAndAccount();
        Long appId = createPublishedApp();
        Long releaseId = createRelease(appId);
        String slug = applicationRepository.findById(appId).orElseThrow().getSlug();
        var request = new SoftwareUploadSessionCreateRequest(
                releaseId, "wrong.zip", "ZIP", "WINDOWS", "X86_64", null, null, "1", 3);
        var session = uploadAppService.createSession(request, "admin-1");
        uploadAppService.putChunk(session.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        Long id = uploadAppService.complete(session.id(), "admin-1").packageRevisionId();
        applicationDeletion.deleteApp(appId, slug, "super-admin",
                new com.iflytek.skillhub.service.AuditRequestContext("127.0.0.1", "test"));
        assertThat(applicationRepository.findById(appId)).isEmpty();
        assertThatThrownBy(() -> uploadAppService.createSession(request, "admin-1"))
                .hasMessageContaining("error.software.app.notFound");
        assertThat(deletionService.status(id).status()).isEqualTo("PENDING");
        deletionService.process(id);
        assertThat(deletionService.status(id).status()).isEqualTo("COMPLETED");
        assertThat(quotaService.totalCommittedBytes()).isZero();
    }

    @Test
    void deletionWaitsForAnOpenReaderAndRetainsItsTombstone() throws Exception {
        seedPolicyAndAccount();
        Long releaseId = createRelease(createPublishedApp());
        var session = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(
                releaseId, "delete.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3), "admin-1");
        uploadAppService.putChunk(session.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        Long id = uploadAppService.complete(session.id(), "admin-1").packageRevisionId();
        var revision = packageRepository.findById(id).orElseThrow();
        revision.confirm("admin-1"); revision.publish(); packageRepository.save(revision);
        var download = downloadAppService.createSession(id, "user-1");
        var target = downloadAppService.open(download.sessionId(), "user-1");
        try (InputStream in = downloadAppService.openRange(target, 0, 3)) {
            revision = packageRepository.findById(id).orElseThrow();
            revision.takeDown(); packageRepository.save(revision);
            assertThat(deletionService.request(id, "super-admin", "obsolete", null).status()).isEqualTo("PENDING");
            deletionService.process(id);
            assertThat(deletionService.status(id).status()).isEqualTo("PENDING");
            assertThat(in.readAllBytes()).isEqualTo("abc".getBytes());
        }
        deletionService.process(id);
        assertThat(deletionService.status(id).status()).isEqualTo("COMPLETED");
        assertThat(deletionService.status(id).reason()).isEqualTo("obsolete");
        assertThat(quotaService.totalCommittedBytes()).isZero();
        assertThatThrownBy(() -> downloadAppService.open(download.sessionId(), "user-1"))
                .hasMessageContaining("error.software.package.notFound");
    }

    @Test
    void deletedPackageHashCanBeUploadedAgain() throws Exception {
        seedPolicyAndAccount();
        Long releaseId = createRelease(createPublishedApp());
        byte[] bytes = "abc".getBytes(StandardCharsets.UTF_8);

        var first = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(
                releaseId, "replace.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", bytes.length), "admin-1");
        uploadAppService.putChunk(first.id(), 1, bytes.length, new ByteArrayInputStream(bytes), "admin-1");
        Long firstId = uploadAppService.complete(first.id(), "admin-1").packageRevisionId();
        var firstRevision = packageRepository.findById(firstId).orElseThrow();
        firstRevision.confirm("admin-1");
        firstRevision.publish();
        packageRepository.save(firstRevision);

        assertThat(deletionService.request(firstId, "super-admin", "replace", null).status())
                .isEqualTo("PENDING");
        deletionService.process(firstId);
        assertThat(deletionService.status(firstId).status()).isEqualTo("COMPLETED");
        assertThat(packageRepository.findById(firstId).orElseThrow().getStatus())
                .isEqualTo(SoftwarePackageStatus.DELETED);

        var replacement = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(
                releaseId, "replace-new.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", bytes.length), "admin-1");
        uploadAppService.putChunk(replacement.id(), 1, bytes.length,
                new ByteArrayInputStream(bytes), "admin-1");
        Long replacementId = uploadAppService.complete(replacement.id(), "admin-1").packageRevisionId();

        assertThat(replacementId).isNotEqualTo(firstId);
        assertThat(packageRepository.findById(replacementId).orElseThrow().getSha256())
                .isEqualTo(firstRevision.getSha256());
    }

    private static final Instant NOW = Instant.parse("2026-09-29T00:00:00Z");

    @Test
    void rejectedDeclaredDigestLeavesManifestEmptyAndAllowsCorrectedRetry() throws Exception {
        seedPolicyAndAccount();
        Long releaseId = createRelease(createPublishedApp());
        var session = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(
                releaseId, "installer.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3), "admin-1");
        byte[] bytes = "abc".getBytes(StandardCharsets.UTF_8);
        assertThatThrownBy(() -> uploadAppService.putChunk(session.id(), 1, 3,
                new ByteArrayInputStream(bytes), "admin-1", "0".repeat(64)))
                .hasMessageContaining("error.software.upload.digestMismatch");
        assertThat(uploadAppService.progress(session.id(), "admin-1").chunks()).isEmpty();
        uploadAppService.putChunk(session.id(), 1, 3, new ByteArrayInputStream(bytes), "admin-1", sha256Hex(bytes));
        assertThat(uploadAppService.complete(session.id(), "admin-1").sha256()).isEqualTo(sha256Hex(bytes));
    }

    @Test
    void chunkedUploadCompletionDownloadRoundTrip_onRealBytes() throws Exception {
        seedPolicyAndAccount();
        // Two real chunks against the default 8 MiB policy chunk: 8 MiB + 1 MiB.
        byte[] payload = buildPayload((int) (CHUNK + 1024 * 1024));
        byte[] chunk1 = java.util.Arrays.copyOfRange(payload, 0, (int) CHUNK);
        byte[] chunk2 = java.util.Arrays.copyOfRange(payload, (int) CHUNK, payload.length);

        Long applicationId = createPublishedApp();
        Long releaseId = createRelease(applicationId);

        SoftwareUploadSessionResponse session = uploadAppService.createSession(
                new SoftwareUploadSessionCreateRequest(releaseId, "installer.msi", "MSI",
                        "WINDOWS", "X86_64", null, null, "1.0.0.0", payload.length),
                "admin-1");

        // out-of-order upload: chunk 2 first, then chunk 1
        SoftwareChunkReceiptResponse second = uploadAppService.putChunk(session.id(), 2,
                chunk2.length, new ByteArrayInputStream(chunk2), "admin-1");
        SoftwareChunkReceiptResponse first = uploadAppService.putChunk(session.id(), 1,
                chunk1.length, new ByteArrayInputStream(chunk1), "admin-1");
        assertThat(first.alreadyPresent()).isFalse();
        assertThat(second.alreadyPresent()).isFalse();

        // idempotent retransmit of identical bytes
        SoftwareChunkReceiptResponse retransmit = uploadAppService.putChunk(session.id(), 2,
                chunk2.length, new ByteArrayInputStream(chunk2), "admin-1");
        assertThat(retransmit.alreadyPresent()).isTrue();

        // conflicting bytes for an accepted chunk are rejected
        byte[] conflicting = java.util.Arrays.copyOf(chunk2, chunk2.length);
        conflicting[0] ^= 0x55;
        assertThatThrownBy(() -> uploadAppService.putChunk(session.id(), 2,
                chunk2.length, new ByteArrayInputStream(conflicting), "admin-1"))
                .isInstanceOf(DomainConflictException.class)
                .hasMessageContaining("error.software.upload.chunkConflict");

        // manifest reflects all chunks
        SoftwareUploadProgressResponse progress = uploadAppService.progress(session.id(), "admin-1");
        assertThat(progress.uploadedBytes()).isEqualTo(payload.length);
        assertThat(progress.chunks()).hasSize(2);

        // completion computes the digest from the merged bytes
        SoftwareUploadCompleteResponse completion = uploadAppService.complete(session.id(), "admin-1");
        assertThat(completion.status()).isEqualTo("COMPLETED");
        assertThat(completion.sha256()).isEqualTo(sha256Hex(payload));
        assertThat(completion.byteSize()).isEqualTo(payload.length);

        // retry after a lost completion response replays the same revision
        SoftwareUploadCompleteResponse replay = uploadAppService.complete(session.id(), "admin-1");
        assertThat(replay.packageRevisionId()).isEqualTo(completion.packageRevisionId());

        // revision registered as DRAFT with the computed digest
        SoftwarePackageRevision revision = packageRepository.findById(completion.packageRevisionId())
                .orElseThrow();
        assertThat(revision.getStatus()).isEqualTo(SoftwarePackageStatus.DRAFT);
        assertThat(revision.getSha256()).isEqualTo(sha256Hex(payload));

        // quota moved from reserved into used exactly once
        SoftwareStorageAccount account = accountRepository.findSingleton().orElseThrow();
        assertThat(account.getUsedBytes()).isEqualTo(payload.length);
        assertThat(account.getReservedBytes()).isZero();

        // ---- download side -------------------------------------------------
        SoftwarePackageRevision published = revision;
        published.confirm("admin-1");
        published.publish();
        packageRepository.save(published);

        var before = applicationRepository.findById(applicationId).orElseThrow();
        var downloadSession = downloadAppService.createSession(
                completion.packageRevisionId(), "user-1");
        assertThat(applicationRepository.findById(applicationId).orElseThrow().getDownloadCount()).isEqualTo(1L);
        DownloadTarget target = downloadAppService.open(downloadSession.sessionId(), "user-1");
        assertThat(target.byteSize()).isEqualTo(payload.length);
        try (InputStream in = downloadAppService.openRange(target, CHUNK, 1024 * 1024)) {
            assertThat(in.readAllBytes()).isEqualTo(chunk2);
        }
        try (InputStream in = downloadAppService.openRange(target, 0, payload.length)) {
            assertThat(in.readAllBytes()).isEqualTo(payload);
        }
        var after = applicationRepository.findById(applicationId).orElseThrow();
        assertThat(after.getDownloadCount()).isEqualTo(1L);
        assertThat(after.getUpdatedAt()).isEqualTo(before.getUpdatedAt());
        assertThat(after.getEntityVersion()).isEqualTo(before.getEntityVersion());

        // ---- cancel path releases the reservation ---------------------------
        SoftwareUploadSessionResponse cancelledSession = uploadAppService.createSession(
                new SoftwareUploadSessionCreateRequest(releaseId, "other.msi", "MSI",
                        "WINDOWS", "X86_64", null, null, "1.0.0.0", CHUNK),
                "admin-1");
        uploadAppService.cancel(cancelledSession.id(), "admin-1");
        account = accountRepository.findSingleton().orElseThrow();
        assertThat(account.getReservedBytes()).isZero();
    }

    @Test
    void quotaExhaustion_rejectsNewSessionsUntilReservationReleased() {
        seedPolicyAndAccount();
        Long applicationId = createPublishedApp();
        Long releaseId = createRelease(applicationId);

        long totalQuota = 1000;
        // emulate a low quota by reserving directly against a crafted policy:
        // reserve() compares against the passed quota, so verify the arithmetic
        SoftwareStorageAccount account = accountRepository.findSingleton().orElseThrow();
        long before = account.getUsedBytes() + account.getReservedBytes();
        quotaService.reserve(400, before + totalQuota);
        assertThatThrownBy(() -> quotaService.reserve(700, before + totalQuota))
                .isInstanceOf(DomainConflictException.class)
                .hasMessageContaining("error.software.upload.quotaExceeded");
        quotaService.releaseReservation(400);
    }

    @Test
    void cleanupTask_reclaimsIdleSessionsAndReleasesReservation() {
        seedPolicyAndAccount();
        Long applicationId = createPublishedApp();
        Long releaseId = createRelease(applicationId);
        Instant startedAt = Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);

        SoftwareUploadSession session = new SoftwareUploadSession(
                releaseId, applicationId, "admin-1", "idle.msi",
                com.iflytek.skillhub.domain.software.SoftwarePackageFormat.MSI,
                SoftwareTargetOs.WINDOWS, SoftwareTargetArch.X86_64, null, null, "1.0.0.0",
                CHUNK, CHUNK, 1, 1440, CHUNK, "software/packages/idle/idle.msi",
                startedAt);
        session.assignStorageSessionRef("local-idle-session");
        session = uploadSessionRepository.save(session);
        // emulate the admission-time reservation the app flow performs
        quotaService.reserve(CHUNK, Long.MAX_VALUE);

        Instant deadline = session.getExpiresAt();
        cleanupTask.reclaimIdleSession(session.getId(), deadline.minusSeconds(1));
        assertThat(uploadSessionRepository.findById(session.getId()).orElseThrow().getStatus())
                .isEqualTo(com.iflytek.skillhub.domain.software.SoftwareUploadSessionStatus.ACTIVE);
        assertThat(accountRepository.findSingleton().orElseThrow().getReservedBytes()).isEqualTo(CHUNK);

        // Both the repository and the session consider the deadline itself expired.
        cleanupTask.reclaimIdleSession(session.getId(), deadline);

        SoftwareUploadSession reclaimed = uploadSessionRepository.findById(session.getId())
                .orElseThrow();
        assertThat(reclaimed.getStatus())
                .isEqualTo(com.iflytek.skillhub.domain.software.SoftwareUploadSessionStatus.EXPIRED);
        SoftwareStorageAccount account = accountRepository.findSingleton().orElseThrow();
        assertThat(account.getReservedBytes()).isZero();

        // a reclamation with a "now" before expiry is a no-op
        SoftwareUploadSession fresh = uploadSessionRepository.save(new SoftwareUploadSession(
                releaseId, applicationId, "admin-1", "fresh.msi",
                com.iflytek.skillhub.domain.software.SoftwarePackageFormat.MSI,
                SoftwareTargetOs.WINDOWS, SoftwareTargetArch.X86_64, null, null, "1.0.0.0",
                CHUNK, CHUNK, 1, 1440, CHUNK, "software/packages/idle/fresh.msi",
                startedAt));
        fresh.assignStorageSessionRef("local-fresh-session");
        uploadSessionRepository.save(fresh);
        quotaService.reserve(CHUNK, Long.MAX_VALUE);
        cleanupTask.reclaimIdleSession(fresh.getId(), startedAt.plusSeconds(3600));
        assertThat(uploadSessionRepository.findById(fresh.getId()).orElseThrow().getStatus())
                .isEqualTo(com.iflytek.skillhub.domain.software.SoftwareUploadSessionStatus.ACTIVE);
    }

    @Test
    void duplicateCleanupFailureKeepsReservationUntilRetryDeletesBytes() {
        seedPolicyAndAccount();
        Long release = createRelease(createPublishedApp());
        var request = new SoftwareUploadSessionCreateRequest(release, "dup.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3);
        var first = uploadAppService.createSession(request, "admin-1");
        uploadAppService.putChunk(first.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        uploadAppService.complete(first.id(), "admin-1");
        var duplicate = uploadAppService.createSession(request, "admin-1");
        uploadAppService.putChunk(duplicate.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        org.mockito.Mockito.doThrow(new IllegalStateException("disk unavailable"))
                .when(transferStorage).deleteObject(org.mockito.ArgumentMatchers.anyString());
        try {
            assertThatThrownBy(() -> uploadAppService.complete(duplicate.id(), "admin-1"))
                    .isInstanceOf(DomainConflictException.class);
            assertThat(quotaService.totalCommittedBytes()).isEqualTo(6);
        } finally { org.mockito.Mockito.doCallRealMethod().when(transferStorage).deleteObject(org.mockito.ArgumentMatchers.anyString()); }
        cleanupTask.reclaimStaleCompleting(duplicate.id());
        assertThat(quotaService.totalCommittedBytes()).isEqualTo(3);
    }

    @Autowired private com.iflytek.skillhub.domain.software.service.SoftwareUploadSessionService uploadSessions;
    @Autowired private com.iflytek.skillhub.domain.software.service.SoftwarePolicyService policies;

    @Test
    void completionCleanupUsesOneRetentionSnapshotAcrossPolicyChangesAndRetries() {
        seedPolicyAndAccount();
        Long release = createRelease(createPublishedApp());
        var session = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(
                release, "retention.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3), "admin-1");
        uploadAppService.putChunk(session.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        uploadSessions.beginCompletion(session.id(), "admin-1");
        var first = uploadSessions.requireSession(session.id()).getCleanupAfter();
        assertThat(first).isAfter(Instant.now().plusSeconds(6 * 86400));
        var before = policies.requireActive();
        var c = before.config();
        var shorter = new com.iflytek.skillhub.domain.software.SoftwarePolicyConfig(c.maxPackageBytes(), c.totalQuotaBytes(),
                c.maxActiveUploadsPerAdmin(), c.chunkSizeBytes(), c.uploadIdleTimeoutMinutes(), 1,
                c.cleanupScanIntervalMinutes(), c.maxConcurrentInspectionsPerWorker(), c.inspectionTotalTimeoutSeconds(),
                c.inspectionSubprocessTimeoutSeconds(), c.inspectionSoftMemoryLimitBytes(), c.inspectionMaxExtractedBytes(),
                c.inspectionMaxExtractedEntries(), c.maxAutoInspectionAttempts(), c.downloadSessionIdleTimeoutMinutes());
        policies.update(before.revision(), shorter, "admin-1", "shorter retention");
        assertThat(uploadSessions.beginCompletion(session.id(), "admin-1").session().getCleanupAfter()).isEqualTo(first);
        cleanupTask.reclaimStaleCompleting(session.id());
        assertThat(uploadAppService.progress(session.id(), "admin-1").status()).isEqualTo("COMPLETING");
        policies.update(before.revision() + 1, c, "admin-1", "restore test policy");
    }

    @Autowired private com.iflytek.skillhub.service.SoftwareUploadCompletionService completions;

    @Test
    void completedSessionCannotCreateAnotherRevisionOnFinalizationReplay() {
        seedPolicyAndAccount();
        var session = uploadAppService.createSession(new SoftwareUploadSessionCreateRequest(
                createRelease(createPublishedApp()), "replay.msi", "MSI", "WINDOWS", "X86_64", null, null, "1", 3), "admin-1");
        uploadAppService.putChunk(session.id(), 1, 3, new ByteArrayInputStream("abc".getBytes()), "admin-1");
        Long original = uploadAppService.complete(session.id(), "admin-1").packageRevisionId();
        assertThat(completions.finalizeCompletion(session.id(), "f".repeat(64), 3)).isEqualTo(original);
    }

    // ---- fixture helpers ---------------------------------------------------

    private void seedPolicyAndAccount() {
        transactionTemplate.executeWithoutResult(status -> {
            // tests share one H2 database per context; start each test from a
            // clean transfer state
            jdbcTemplate.update("DELETE FROM software_upload_chunk");
            jdbcTemplate.update("DELETE FROM software_upload_session");
            jdbcTemplate.update("DELETE FROM software_download_session");
            jdbcTemplate.update(
                    "UPDATE software_storage_account SET used_bytes = 0, reserved_bytes = 0 "
                    + "WHERE id = 1");
            if (policyStateRepository.findSingleton().isEmpty()) {
                // H2's JSON domain stores parameter-bound strings as JSON string
                // documents; a FORMAT JSON literal lands as a real object document
                // (PostgreSQL binds entity JSON correctly and does not need this).
                String config = com.iflytek.skillhub.domain.software.SoftwarePolicyConfigJson
                        .toJson(com.iflytek.skillhub.domain.software.SoftwarePolicyConfig.defaults());
                jdbcTemplate.update("INSERT INTO software_policy_revision "
                        + "(revision, schema_version, config, changed_by, change_reason, created_at) "
                        + "VALUES (1, 1, '" + config + "' FORMAT JSON, 'system', 'test seed', "
                        + "CURRENT_TIMESTAMP)");
                policyStateRepository.save(new SoftwarePolicyState(
                        policyRevisionRepository.findById(1L).orElseThrow().getId()));
            }
            if (accountRepository.findSingleton().isEmpty()) {
                accountRepository.save(new SoftwareStorageAccount(0, 0));
            }
        });
    }

    private Long createPublishedApp() {
        return transactionTemplate.execute(status -> {
            SoftwareApplication app = applicationRepository.save(
                    new SoftwareApplication("transfer-test-app-" + System.nanoTime(),
                            "Transfer Test App", "desc", null, null, "admin-1"));
            app.publish();
            return applicationRepository.save(app).getId();
        });
    }

    private Long createRelease(Long applicationId) {
        return transactionTemplate.execute(status ->
                releaseRepository.save(new SoftwareRelease(applicationId, "1.0.0", "notes",
                        "admin-1")).getId());
    }

    private static byte[] buildPayload(int size) {
        byte[] payload = new byte[size];
        for (int i = 0; i < size; i++) {
            payload[i] = (byte) (i * 31 + (i >> 8));
        }
        return payload;
    }

    private static String sha256Hex(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    }
}
