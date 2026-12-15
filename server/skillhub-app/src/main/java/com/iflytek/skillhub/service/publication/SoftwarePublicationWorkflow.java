package com.iflytek.skillhub.service.publication;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.iflytek.skillhub.domain.plugin.service.PluginActor;
import com.iflytek.skillhub.domain.publication.PublicationTask;
import com.iflytek.skillhub.domain.shared.exception.*;
import com.iflytek.skillhub.domain.software.*;
import com.iflytek.skillhub.dto.publication.PublicationDraft;
import com.iflytek.skillhub.dto.software.*;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.SoftwareAdminAppService;
import com.iflytek.skillhub.service.SoftwareUploadAppService;
import com.iflytek.skillhub.service.SoftwareInspectionAppService;
import com.iflytek.skillhub.service.SoftwareTransferAuditService;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

/** Creates one resumable checkpoint per application, version, transfer chunk and lifecycle action. */
@Service
public class SoftwarePublicationWorkflow implements PublicationWorkflow {
    private final SoftwareAdminAppService admin;
    private final SoftwareUploadAppService uploads;
    private final SoftwareApplicationRepository applications;
    private final SoftwareReleaseRepository releases;
    private final SoftwarePackageRevisionRepository packages;
    private final SoftwareInspectionTaskRepository inspections;
    private final SoftwareInspectionAppService inspectionApp;
    private final PublicationMaterialService materials;
    private final SoftwareTransferAuditService transferAudit;
    private final ObjectMapper mapper;
    public SoftwarePublicationWorkflow(SoftwareAdminAppService admin, SoftwareUploadAppService uploads,
            SoftwareApplicationRepository applications, SoftwareReleaseRepository releases,
            SoftwarePackageRevisionRepository packages, SoftwareInspectionTaskRepository inspections,
            SoftwareInspectionAppService inspectionApp, PublicationMaterialService materials,
            SoftwareTransferAuditService transferAudit, ObjectMapper mapper) {
        this.admin = admin; this.uploads = uploads; this.applications = applications; this.releases = releases;
        this.packages = packages; this.inspections = inspections; this.inspectionApp = inspectionApp;
        this.materials = materials; this.mapper = mapper;
        this.transferAudit = transferAudit;
    }
    public String type() { return "SOFTWARE"; }
    public void cancel(PublicationTask task, ObjectNode progress, String owner) {
        if (progress.has("uploadId") && !progress.has("packageId")) {
            var upload = uploads.progress(progress.path("uploadId").asLong(), owner);
            if (upload.status().equals("ACTIVE")) uploads.cancel(upload.sessionId(), owner);
        }
    }
    public String advance(PublicationTask task, PublicationDraft draft, ObjectNode progress,
            PluginActor actor, AuditRequestContext audit) throws java.io.IOException {
        if (!actor.superAdmin() && !actor.platformRoles().contains("SOFTWARE_ADMIN")) throw new DomainForbiddenException("error.publication.softwareRole");
        if (blank(draft.slug()) || blank(draft.name()) || blank(draft.version()) || blank(draft.format())
                || blank(draft.targetOs()) || blank(draft.targetArch())) throw new DomainBadRequestException("error.publication.required");
        SoftwarePackageFormat format;
        SoftwareTargetOs targetOs;
        SoftwareTargetArch targetArch;
        try {
            format = SoftwarePackageFormat.valueOf(draft.format().toUpperCase(Locale.ROOT).replace('.', '_').replace('-', '_'));
            targetOs = SoftwareTargetOs.valueOf(draft.targetOs().toUpperCase(Locale.ROOT));
            targetArch = SoftwareTargetArch.valueOf(draft.targetArch().toUpperCase(Locale.ROOT).replace('-', '_'));
            if (targetOs == SoftwareTargetOs.UNKNOWN || targetArch == SoftwareTargetArch.UNKNOWN) {
                throw new DomainBadRequestException("error.publication.required");
            }
        } catch (IllegalArgumentException invalid) { throw new DomainBadRequestException("error.publication.required"); }
        if (!progress.has("appId")) {
            SoftwareApplication app;
            if (draft.appId() != null) {
                app = applications.findById(draft.appId()).orElseThrow(() -> new DomainBadRequestException("error.software.app.notFound", draft.appId()));
                if (!app.getSlug().equals(draft.slug())) throw new DomainConflictException("error.publication.target");
            } else {
                if (applications.findBySlug(draft.slug()).isPresent()) throw new DomainConflictException("error.publication.target");
                app = admin.createApp(new SoftwareAppCreateRequest(draft.slug(), draft.name(), draft.description(), null, null), actor.userId(), audit);
            }
            if (app.getStatus() == SoftwareApplicationStatus.TAKEN_DOWN) throw new DomainConflictException("error.publication.target");
            progress.put("appId", app.getId()).put("phase", "APPLICATION");
            var confirmedDraft = (ObjectNode) mapper.valueToTree(draft);
            confirmedDraft.put("appId", app.getId()); task.updateDraft(mapper.writeValueAsString(confirmedDraft));
            receipt(progress, draft).put("resourceId", app.getId()).put("status", "DRAFT");
            return "RUNNING";
        }
        long appId = progress.path("appId").asLong();
        var app = applications.findById(appId).orElseThrow(() -> new DomainBadRequestException("error.software.app.notFound", appId));
        if (app.getStatus() == SoftwareApplicationStatus.TAKEN_DOWN) throw new DomainConflictException("error.publication.target");
        if (!progress.has("releaseId")) {
            var release = releases.findByApplicationIdAndDisplayVersion(appId, draft.version()).orElseGet(() ->
                    admin.createRelease(appId, new SoftwareReleaseCreateRequest(draft.version(), draft.description()), actor.userId(), audit));
            progress.put("releaseId", release.getId()).put("phase", "VERSION");
            receipt(progress, draft).put("resourceId", appId)
                    .put("releaseId", release.getId()).put("version", release.getDisplayVersion());
            return "RUNNING";
        }
        if (!progress.has("packageId")) {
            if (!progress.has("uploadId")) {
                long releaseId = progress.path("releaseId").asLong();
                var pending = new SoftwareUploadSessionCreateRequest(releaseId, task.getFileName(),
                        format.name(), targetOs.name(), targetArch.name(), blank(draft.targetDistro()) ? null : draft.targetDistro(),
                        applicability(draft), draft.version(), task.getByteSize());
                if (reuseDraft(task, draft, progress, pending, actor.userId(), audit)) {
                    return "RUNNING";
                }
                var upload = uploads.createSession(pending, actor.userId());
                progress.put("uploadId", upload.id()).put("phase", "UPLOADING");
                return "RUNNING";
            }
            long uploadId = progress.path("uploadId").asLong();
            var upload = uploads.progress(uploadId, actor.userId());
            if (SoftwareUploadSessionStatus.EXPIRED.name().equals(upload.status())
                    || SoftwareUploadSessionStatus.CANCELLED.name().equals(upload.status())) {
                progress.remove(java.util.List.of("uploadId", "uploadedBytes"));
                return "RUNNING";
            }
            var received = new HashSet<Integer>();
            upload.chunks().forEach(chunk -> received.add(chunk.chunkNo()));
            for (int chunk = 1; chunk <= upload.totalChunks(); chunk++) {
                if (received.contains(chunk)) continue;
                long offset = (chunk - 1L) * upload.chunkSizeBytes();
                int length = Math.toIntExact(Math.min(upload.chunkSizeBytes(), task.getByteSize() - offset));
                try (var input = materials.stored(task.getMaterialKey(), task.getFileName(), task.getByteSize()).getInputStream()) {
                    input.skipNBytes(offset);
                    byte[] bytes = input.readNBytes(length);
                    if (bytes.length != length) throw new java.io.IOException("Stored material length changed");
                    uploads.putChunk(uploadId, chunk, length, new ByteArrayInputStream(bytes), actor.userId());
                }
                progress.put("phase", "UPLOADING").put("uploadedBytes", offset + length);
                return "RUNNING";
            }
            var completed = uploads.complete(uploadId, actor.userId());
            if (completed.packageRevisionId() == null) throw new DomainConflictException("error.publication.state");
            recordPackage(progress, draft, completed.packageRevisionId());
            return "RUNNING";
        }
        long packageId = progress.path("packageId").asLong();
        var pkg = packages.findById(packageId).orElseThrow(() -> new DomainBadRequestException("error.software.package.notFound", packageId));
        if (pkg.getStatus() != SoftwarePackageStatus.DRAFT && pkg.getStatus() != SoftwarePackageStatus.PUBLISHED) {
            throw new DomainConflictException("error.publication.target");
        }
        if (!pkg.isConfirmed()) {
            if (blank(pkg.getApplicabilityNote())) {
                admin.updatePackageNote(packageId, new SoftwarePackageNoteRequest(applicability(draft)), actor.userId(), audit);
            }
            var inspection = inspections.findByPackageRevisionId(packageId);
            if (inspection.isPresent()) {
                switch (inspection.get().getStatus()) {
                    case PENDING, LEASED -> { progress.put("phase", "INSPECTING"); return "WAITING"; }
                    case EXHAUSTED -> throw new DomainConflictException("error.software.package.inspectionIncomplete", packageId);
                    case BASIC_FAILED -> throw new DomainConflictException("error.software.package.inspectionFailed", packageId);
                    case METADATA_FAILED -> {
                        if (blank(draft.rawVersionFields())) { progress.put("phase", "METADATA_REQUIRED"); return "WAITING"; }
                        inspectionApp.confirmMetadata(inspection.get().getId(), mapper.readValue(draft.rawVersionFields(), new com.fasterxml.jackson.core.type.TypeReference<java.util.Map<String, String>>() {}), actor.userId(), audit);
                    }
                    case SUCCEEDED -> admin.confirmPackage(packageId, actor.userId(), audit);
                }
            } else admin.confirmPackage(packageId, actor.userId(), audit);
            progress.put("phase", "CONFIRMED");
            return "RUNNING";
        }
        if (pkg.getStatus() == SoftwarePackageStatus.DRAFT) {
            admin.publishPackage(packageId, actor.userId(), audit);
            progress.put("phase", "PUBLISHING");
            return "RUNNING";
        }
        if (app.getStatus() == SoftwareApplicationStatus.DRAFT) admin.publishApp(appId, actor.userId(), audit);
        receipt(progress, draft).put("status", "PUBLISHED");
        progress.put("phase", "SUBMITTED");
        return "COMPLETE";
    }

    private boolean reuseDraft(PublicationTask task, PublicationDraft draft, ObjectNode progress,
            SoftwareUploadSessionCreateRequest request, String owner, AuditRequestContext audit) throws IOException {
        if (!packages.existsByReleaseIdAndStatusAndCreatedByAndByteSize(
                request.releaseId(), SoftwarePackageStatus.DRAFT, owner, request.byteSize())) {
            return false;
        }
        var material = materials.stored(task.getMaterialKey(), task.getFileName(), task.getByteSize());
        String sha256 = materialDigest(material);
        var pkg = packages.findLockedByReleaseIdAndSha256(request.releaseId(), sha256).orElse(null);
        if (pkg == null || pkg.getStatus() != SoftwarePackageStatus.DRAFT || pkg.isConfirmed()
                || !pkg.getCreatedBy().equals(owner) || pkg.getByteSize() != request.byteSize()
                || !pkg.getFormat().name().equals(request.format())
                || !pkg.getTargetOs().name().equals(request.targetOs())
                || !pkg.getTargetArch().name().equals(request.targetArch())
                || !Objects.equals(pkg.getTargetDistro(), request.targetDistro())
                || !pkg.getOriginalFullVersion().equals(request.originalFullVersion())) {
            return false;
        }
        long packageId = pkg.getId();
        var inspection = inspections.findByPackageRevisionId(packageId).orElse(null);
        boolean exhausted = inspection != null && inspection.getStatus() == SoftwareInspectionTaskStatus.EXHAUSTED;
        if (!exhausted && resultIndex(progress, packageId) < 0) return false;

        if (exhausted) inspectionApp.retry(inspection.getId(), owner, audit);
        if (materials.restoreMissingObject(pkg.getObjectKey(), material)) {
            transferAudit.record(owner, "software.package.recoverStorage", "SOFTWARE_PACKAGE", packageId,
                    Map.of("sha256", sha256, "byteSize", pkg.getByteSize(), "publicationId", task.getId()));
        }
        recordPackage(progress, draft, packageId);
        return true;
    }

    private String materialDigest(MultipartFile material) throws IOException {
        try (var input = new DigestInputStream(
                material.getInputStream(), MessageDigest.getInstance("SHA-256"))) {
            if (input.transferTo(OutputStream.nullOutputStream()) != material.getSize()) {
                throw new IOException("Stored material length changed");
            }
            return HexFormat.of().formatHex(input.getMessageDigest().digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    private void recordPackage(ObjectNode progress, PublicationDraft draft, long packageId) {
        int previous = resultIndex(progress, packageId);
        if (previous >= 0) progress.put("activeResultIndex", previous);
        progress.put("packageId", packageId).put("phase", "INSPECTING").remove("revalidateMaterial");
        receipt(progress, draft).put("resourceId", progress.path("appId").asLong())
                .put("releaseId", progress.path("releaseId").asLong())
                .put("packageRevisionId", packageId).put("status", "DRAFT");
    }

    private int resultIndex(ObjectNode progress, long packageId) {
        var rows = progress.path("results");
        for (int i = 0; i < rows.size(); i++) {
            if (rows.get(i).path("packageRevisionId").asLong(-1) == packageId) return i;
        }
        return -1;
    }

    private boolean blank(String value) { return value == null || value.isBlank(); }
    private String applicability(PublicationDraft draft) {
        String platform = switch (draft.targetOs().toUpperCase(Locale.ROOT)) {
            case "WINDOWS" -> "Windows";
            case "MACOS" -> "macOS";
            default -> "Linux";
        };
        String distro = blank(draft.targetDistro()) ? "" : " / " + draft.targetDistro().trim();
        return platform + distro + " / " + draft.targetArch().toLowerCase(Locale.ROOT);
    }
    private ObjectNode receipt(ObjectNode progress, PublicationDraft draft) {
        var rows = progress.withArray("results");
        int index = progress.path("activeResultIndex").asInt(-1);
        if (index < 0 || index >= rows.size()) {
            index = rows.size(); progress.put("activeResultIndex", index);
            rows.addObject().put("candidateId", "software-" + index).put("type", "SOFTWARE")
                    .put("slug", draft.slug()).put("version", draft.version()).put("status", "DRAFT");
        }
        return (ObjectNode) rows.get(index);
    }
}
