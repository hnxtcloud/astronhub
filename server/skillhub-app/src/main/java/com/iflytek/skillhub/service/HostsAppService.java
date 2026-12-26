package com.iflytek.skillhub.service;

import com.iflytek.skillhub.auth.settings.SystemSetting;
import com.iflytek.skillhub.auth.settings.SystemSettingRepository;
import com.iflytek.skillhub.domain.audit.AuditDetail;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.dto.HostsResponse;
import com.iflytek.skillhub.dto.HostsUpdateRequest;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Stores the complete hosts profile used by xthub-cli and exposes an immutable snapshot. */
@Service
public class HostsAppService {
    public static final String SETTING_KEY = "cli.hosts";
    private static final String CONTENT = "content";
    private static final int MAX_SIZE = 65536;
    private static final Pattern HOSTNAME = Pattern.compile(
            "(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?",
            Pattern.CASE_INSENSITIVE);

    private final SystemSettingRepository settings;
    private final AuditLogService auditLog;
    private final RequestIdAccessor requestIds;

    public HostsAppService(SystemSettingRepository settings,
                           AuditLogService auditLog,
                           RequestIdAccessor requestIds) {
        this.settings = settings;
        this.auditLog = auditLog;
        this.requestIds = requestIds;
    }

    public HostsResponse current() {
        return toResponse(loadSetting());
    }

    @Transactional
    public HostsResponse update(HostsUpdateRequest request,
                                String actorUserId,
                                AuditRequestContext context) {
        String content = validate(request.content());
        SystemSetting setting = loadSetting();
        if (setting.getVersion() != request.version()) {
            throw new DomainConflictException("error.system.settings.version.conflict");
        }
        String currentContent = content(setting);
        if (currentContent.equals(content)) {
            return toResponse(setting);
        }
        setting.update(Map.of(CONTENT, content), actorUserId);
        settings.saveAndFlush(setting);
        auditLog.record(actorUserId, "CLI_HOSTS_UPDATE", "SYSTEM_SETTING", setting.getId(),
                requestIds.current(), context.clientIp(), context.userAgent(),
                AuditDetail.builder()
                        .put("previousLength", currentContent.length())
                        .put("currentLength", content.length())
                        .put("version", setting.getVersion())
                        .build());
        return toResponse(setting);
    }

    private SystemSetting loadSetting() {
        return settings.findBySettingKey(SETTING_KEY)
                .orElseThrow(() -> new IllegalStateException("Missing required cli.hosts setting"));
    }

    private static HostsResponse toResponse(SystemSetting setting) {
        return new HostsResponse(content(setting), setting.getVersion(), setting.getUpdatedAt());
    }

    private static String content(SystemSetting setting) {
        Object value = setting.getValue().get(CONTENT);
        return value instanceof String ? (String) value : "";
    }

    private static String validate(String input) {
        if (input == null || input.length() > MAX_SIZE || input.indexOf('\0') >= 0) {
            throw new DomainBadRequestException("error.system.hosts.invalid");
        }
        boolean mapping = false;
        for (String line : input.split("\\r\\n|\\n|\\r", -1)) {
            String record = line.split("#", 2)[0].trim();
            if (record.isEmpty()) continue;
            String[] fields = record.split("\\s+");
            if (fields.length < 2 || !validAddress(fields[0])) {
                throw new DomainBadRequestException("error.system.hosts.invalid");
            }
            for (int index = 1; index < fields.length; index++) {
                String host = fields[index].toLowerCase(Locale.ROOT).replaceFirst("\\.$", "");
                if (host.length() > 253 || !HOSTNAME.matcher(host).matches()) {
                    throw new DomainBadRequestException("error.system.hosts.invalid");
                }
            }
            mapping = true;
        }
        if (!mapping) throw new DomainBadRequestException("error.system.hosts.empty");
        return input;
    }

    private static boolean validAddress(String value) {
        try {
            if (value.contains(":")) return InetAddress.getByName(value).getHostAddress() != null;
            String[] octets = value.split("\\.", -1);
            if (octets.length != 4) return false;
            for (String octet : octets) {
                if (octet.isEmpty() || octet.length() > 3 || !octet.chars().allMatch(Character::isDigit)
                        || Integer.parseInt(octet) > 255) return false;
            }
            return true;
        } catch (UnknownHostException | NumberFormatException invalid) {
            return false;
        }
    }
}
