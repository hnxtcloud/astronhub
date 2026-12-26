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
    private static final String MAVEN_REPOSITORY = "mavenRepository";
    private static final String PYPI_INDEX = "pypiIndex";
    private static final String GO_PROXY = "goProxy";
    private static final String INVALID_NPM_REGISTRY = "error.system.dependencySources.invalidNpmRegistry";
    private static final String INVALID_MAVEN_REPOSITORY = "error.system.dependencySources.invalidMavenRepository";
    private static final String INVALID_SOURCE = "error.system.dependencySources.invalidSource";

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

    public String source(String source) {
        DependencySourcesSettingsResponse current = current();
        return switch (source) {
            case "npm" -> current.npmRegistry();
            case "maven" -> current.mavenRepository();
            case "pypi" -> current.pypiIndex();
            case "go" -> current.goProxy();
            default -> throw new IllegalArgumentException("Unknown dependency source: " + source);
        };
    }

    @Transactional
    public DependencySourcesSettingsResponse update(DependencySourcesUpdateRequest request,
                                                     String actorUserId,
                                                     AuditRequestContext context) {
        SystemSetting setting = loadSetting();
        if (setting.getVersion() != request.version()) {
            throw new DomainConflictException("error.system.settings.version.conflict");
        }
        DependencySourcesSettingsResponse current = toResponse(setting);
        String npmRegistry = validateRepositoryUrl(request.npmRegistry(), INVALID_NPM_REGISTRY);
        String mavenRepository = request.mavenRepository() == null
                ? current.mavenRepository()
                : validateRepositoryUrl(request.mavenRepository(), INVALID_MAVEN_REPOSITORY);
        String pypiIndex = request.pypiIndex() == null
                ? current.pypiIndex() : validateRepositoryUrl(request.pypiIndex(), INVALID_SOURCE);
        String goProxy = request.goProxy() == null
                ? current.goProxy() : validateRepositoryUrl(request.goProxy(), INVALID_SOURCE);
        if (goProxy.contains(",") || goProxy.contains("|")) {
            throw new DomainBadRequestException(INVALID_SOURCE);
        }
        if (npmRegistry.equals(current.npmRegistry()) && mavenRepository.equals(current.mavenRepository())
                && pypiIndex.equals(current.pypiIndex()) && goProxy.equals(current.goProxy())) {
            return current;
        }

        Map<String, Object> previous = setting.getValue();
        setting.update(Map.of(NPM_REGISTRY, npmRegistry, MAVEN_REPOSITORY, mavenRepository,
                PYPI_INDEX, pypiIndex, GO_PROXY, goProxy), actorUserId);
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
        Map<String, Object> value = setting.getValue();
        return new DependencySourcesSettingsResponse(
                (String) value.getOrDefault(NPM_REGISTRY, ""),
                (String) value.getOrDefault(MAVEN_REPOSITORY, ""),
                (String) value.getOrDefault(PYPI_INDEX, ""),
                (String) value.getOrDefault(GO_PROXY, ""),
                setting.getVersion());
    }

    private static String validateRepositoryUrl(String input, String invalidUrlKey) {
        String value = input.strip();
        if (value.isEmpty()) {
            return value;
        }

        URI uri;
        try {
            uri = URI.create(value);
        } catch (IllegalArgumentException invalid) {
            throw new DomainBadRequestException(invalidUrlKey);
        }
        if (uri.getHost() == null || uri.getPort() > 65535
                || (!"http".equalsIgnoreCase(uri.getScheme()) && !"https".equalsIgnoreCase(uri.getScheme()))
                || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null) {
            throw new DomainBadRequestException(invalidUrlKey);
        }
        return value;
    }
}
