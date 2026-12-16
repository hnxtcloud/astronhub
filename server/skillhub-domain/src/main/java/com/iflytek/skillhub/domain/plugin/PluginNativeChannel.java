package com.iflytek.skillhub.domain.plugin;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;

/** Optional native destinations. Every release also requires hosted archive verification. */
public enum PluginNativeChannel {
    GIT,
    NPM;

    private static final ObjectMapper INVENTORY = new ObjectMapper();

    @JsonCreator
    public static PluginNativeChannel fromName(String name) {
        return valueOf(name);
    }

    public static Set<PluginNativeChannel> available(
            PluginVisibility visibility, List<PluginDistribution> archives) {
        var channels = EnumSet.noneOf(PluginNativeChannel.class);
        if (visibility != PluginVisibility.PUBLIC) return channels;
        for (var archive : archives) {
            switch (archive.getRuntimeKey()) {
                case "claude-code", "codex" -> channels.add(GIT);
                case "pi" -> {
                    if (hasOriginalNpmPackage(archive)) channels.add(NPM);
                }
            }
        }
        return channels;
    }

    public static boolean hasOriginalNpmPackage(PluginDistribution pi) {
        if (pi.getInventoryJson() == null) return false;
        try {
            return "ORIGINAL_NPM_TGZ".equals(
                    INVENTORY.readTree(pi.getInventoryJson()).path("packaging").asText());
        } catch (JsonProcessingException ex) {
            return false;
        }
    }
}
