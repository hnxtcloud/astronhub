package com.iflytek.skillhub.dto.mcp;

import java.util.List;

/** First file is the executable distribution, remaining files are offline dependencies. */
public record McpLocalPackage(
        String kind, String entrypoint, List<PackageFile> files, String displayName, String slug,
        List<String> missingDependencies, List<String> supportedPlatforms) {
    public record PackageFile(String fileName, String sha256, long size, String name, String version,
                              String os, String cpu) {}
}
