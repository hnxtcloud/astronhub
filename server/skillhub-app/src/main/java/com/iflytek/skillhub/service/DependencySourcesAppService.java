package com.iflytek.skillhub.service;

import com.iflytek.skillhub.auth.settings.SystemSetting;
import com.iflytek.skillhub.auth.settings.SystemSettingRepository;
import com.iflytek.skillhub.domain.audit.AuditDetail;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.dto.DependencySourcesSettingsResponse;
import com.iflytek.skillhub.dto.DependencySourcesUpdateRequest;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.net.URI;
import java.util.Map;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class DependencySourcesAppService {
    private static final String SETTING_KEY = "cli.dependencySources";
    private static final String NPM_REGISTRY = "npmRegistry";
    private static final String INVALID_REGISTRY = "error.system.dependencySources.invalidNpmRegistry";

    private final SystemSettingRepository settings;
    private final AuditLogService auditLog;
    private final RequestIdAccessor requestIds;

    public DependencySourcesAppService(SystemSettingRepository settings,
                                       AuditLogService auditLog,
                                       RequestIdAccessor requestIds) {
        this.settings = settings;
        this.auditLog = auditLog;
        this.requestIds = requestIds;
    }

    public DependencySourcesSettingsResponse current() {
        return toResponse(loadSetting());
    }

    @Transactional
    public DependencySourcesSettingsResponse update(DependencySourcesUpdateRequest request,
                                                     String actorUserId,
                                                     AuditRequestContext context) {
        SystemSetting setting = loadSetting();
        if (setting.getVersion() != request.version()) {
            throw new DomainConflictException("error.system.settings.version.conflict");
        }
        String npmRegistry = validateRegistry(request.npmRegistry());
        if (npmRegistry.equals(readRegistry(setting))) {
            return toResponse(setting);
        }

        Map<String, Object> previous = setting.getValue();
        setting.update(Map.of(NPM_REGISTRY, npmRegistry), actorUserId);
        settings.saveAndFlush(setting);
        auditLog.record(actorUserId, "DEPENDENCY_SOURCES_UPDATE", "SYSTEM_SETTING", setting.getId(),
                requestIds.current(), context.clientIp(), context.userAgent(),
                AuditDetail.builder().put("previous", previous).put("current", setting.getValue()).build());
        return toResponse(setting);
    }

    private SystemSetting loadSetting() {
        return settings.findBySettingKey(SETTING_KEY)
                .orElseThrow(() -> new IllegalStateException("Missing required cli.dependencySources setting"));
    }

    private static DependencySourcesSettingsResponse toResponse(SystemSetting setting) {
        return new DependencySourcesSettingsResponse(readRegistry(setting), setting.getVersion());
    }

    private static String readRegistry(SystemSetting setting) {
        return (String) setting.getValue().getOrDefault(NPM_REGISTRY, "");
    }

    private static String validateRegistry(String input) {
        String value = input.strip();
        if (value.isEmpty()) {
            return value;
        }

        URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException invalid) {
            throw new DomainBadRequestException(INVALID_REGISTRY);
        }
        if (uri.getHost() == null || uri.getPort() > 65535
                || (!"http".equalsIgnoreCase(uri.getScheme()) && !"https".equalsIgnoreCase(uri.getScheme()))
                || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new DomainBadRequestException(INVALID_REGISTRY);
        }
        return value;
    }
}
