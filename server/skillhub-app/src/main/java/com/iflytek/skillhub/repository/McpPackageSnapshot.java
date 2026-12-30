package com.iflytek.skillhub.repository;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.iflytek.skillhub.domain.mcp.McpEntryRevision;
import com.iflytek.skillhub.domain.mcp.service.McpCatalogWorkflow;
import com.iflytek.skillhub.dto.mcp.McpLocalPackage;

/** Only server-generated package snapshots can authorize an artifact download. */
final class McpPackageSnapshot {
    private McpPackageSnapshot() {}

    static McpLocalPackage read(McpEntryRevision revision, ObjectMapper mapper) {
        if (!McpCatalogWorkflow.SOURCE_LOCAL_PACKAGE.equals(revision.getSourceKind())) return null;
        try {
            return mapper.readValue(revision.getSourceSnapshot(), McpLocalPackage.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Invalid MCP package snapshot for revision " + revision.getId(), e);
        }
    }
}
