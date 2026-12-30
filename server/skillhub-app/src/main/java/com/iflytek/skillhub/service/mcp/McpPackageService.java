package com.iflytek.skillhub.service.mcp;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.mcp.McpProfileTemplate;
import com.iflytek.skillhub.domain.mcp.McpTransportType;
import com.iflytek.skillhub.domain.mcp.McpVisibility;
import com.iflytek.skillhub.domain.mcp.service.McpActor;
import com.iflytek.skillhub.domain.mcp.service.McpCatalogWorkflow;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.dto.mcp.McpLocalPackage;
import com.iflytek.skillhub.dto.mcp.McpManagementDtos.McpEntryView;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import com.iflytek.skillhub.repository.McpManagementQueryRepository;
import com.iflytek.skillhub.service.AuditRequestContext;
import com.iflytek.skillhub.service.CapabilityCatalogAppService;
import com.iflytek.skillhub.storage.ObjectStorageService;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

/** Packages stay private until their owning revision is published and visible to the caller. */
@Service
public class McpPackageService {
    private static final Logger LOG = LoggerFactory.getLogger(McpPackageService.class);
    private final McpPackageInspector inspector;
    private final McpCatalogWorkflow workflow;
    private final McpManagementQueryRepository queries;
    private final CapabilityCatalogAppService catalog;
    private final ObjectStorageService storage;
    private final ObjectMapper mapper;
    private final AuditLogService audit;
    private final RequestIdAccessor requestIds;

    public McpPackageService(McpPackageInspector inspector, McpCatalogWorkflow workflow,
            McpManagementQueryRepository queries, CapabilityCatalogAppService catalog,
            ObjectStorageService storage, ObjectMapper mapper, AuditLogService audit, RequestIdAccessor requestIds) {
        this.inspector = inspector;
        this.workflow = workflow;
        this.queries = queries;
        this.catalog = catalog;
        this.storage = storage;
        this.mapper = mapper;
        this.audit = audit;
        this.requestIds = requestIds;
    }

    public McpLocalPackage inspect(List<MultipartFile> files, String entrypoint) {
        try {
            return inspector.inspect(files, entrypoint);
        } catch (IOException e) {
            throw new DomainBadRequestException("error.mcp.packageInvalid");
        }
    }

    @Transactional(rollbackFor = IOException.class)
    public McpEntryView submit(List<MultipartFile> files, String entrypoint, Long entryId, Long namespaceId,
            String slug, String displayName, McpVisibility visibility, McpActor actor, AuditRequestContext context)
            throws IOException {
        McpLocalPackage manifest = inspect(files, entrypoint);
        if (!manifest.missingDependencies().isEmpty()) {
            throw new DomainBadRequestException("error.mcp.packageDependencies");
        }
        String snapshot = mapper.writeValueAsString(manifest);
        var profiles = List.of(new McpProfileTemplate("local", manifest.displayName(), McpTransportType.STDIO,
                null, "xthub-local-package", List.of(), List.of()));
        Long revisionId;
        if (entryId == null) {
            if (namespaceId == null || slug == null || !slug.matches("[a-z0-9][a-z0-9-]{1,63}")) {
                throw new DomainBadRequestException("error.mcp.metadata");
            }
            var entry = workflow.createEntry(namespaceId, slug, displayName, null, visibility, profiles,
                    McpCatalogWorkflow.SOURCE_LOCAL_PACKAGE, snapshot, actor);
            entryId = entry.getId();
            revisionId = queries.detail(entryId, actor).revisions().getFirst().id();
        } else {
            revisionId = workflow.createDraftRevision(entryId, null, profiles, McpCatalogWorkflow.SOURCE_LOCAL_PACKAGE,
                    snapshot, null, actor).getId();
        }
        cleanupAfter(revisionId, manifest, TransactionSynchronization.STATUS_ROLLED_BACK);
        for (int i = 0; i < files.size(); i++) {
            var file = manifest.files().get(i);
            try (InputStream input = files.get(i).getInputStream()) {
                storage.putObject(key(revisionId, file.sha256()), input, file.size(), "application/octet-stream");
            }
        }
        workflow.submitRevision(revisionId, actor);
        record("mcp.package.submit", revisionId, manifest.files().getFirst().sha256(), actor, context);
        return queries.detail(entryId, actor);
    }

    public record Download(InputStream stream, long size) {}

    public Download download(String namespace, String slug, int revision, String digest,
                             McpActor actor, AuditRequestContext context) {
        var published = catalog.getMcpConnectionProfiles(namespace, slug, actor.userId(),
                actor.namespaceRoles(), actor.platformRoles());
        if (published.revision() != revision || published.localPackage() == null) {
            throw new DomainNotFoundException("mcp.not_found", namespace, slug);
        }
        var file = published.localPackage().files().stream().filter(item -> item.sha256().equals(digest))
                .findFirst().orElseThrow(() -> new DomainNotFoundException("mcp.not_found", namespace, slug));
        record("mcp.package.download", published.revisionId(), file.sha256(), actor, context);
        return new Download(storage.getObject(key(published.revisionId(), file.sha256())), file.size());
    }

    private void record(String action, Long revisionId, String digest, McpActor actor, AuditRequestContext context) {
        audit.record(actor.userId(), action, "MCP_REVISION", revisionId, requestIds.current(), context.clientIp(),
                context.userAgent(), "{\"sha256\":\"" + digest + "\"}");
    }

    private static String key(Long revisionId, String digest) {
        return "mcp/packages/" + revisionId + "/" + digest;
    }

    void cleanupAfter(Long revisionId, McpLocalPackage localPackage, int expectedStatus) {
        if (localPackage == null) return;
        var keys = localPackage.files().stream().map(file -> key(revisionId, file.sha256())).toList();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != expectedStatus) return;
                try {
                    storage.deleteObjects(keys);
                } catch (RuntimeException e) {
                    LOG.error("Could not remove MCP package objects for revision {}", revisionId, e);
                }
            }
        });
    }
}
