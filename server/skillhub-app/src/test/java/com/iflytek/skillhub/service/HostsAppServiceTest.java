package com.iflytek.skillhub.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.iflytek.skillhub.auth.settings.SystemSetting;
import com.iflytek.skillhub.auth.settings.SystemSettingRepository;
import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainConflictException;
import com.iflytek.skillhub.dto.HostsUpdateRequest;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class HostsAppServiceTest {
    @Mock private SystemSettingRepository settings;
    @Mock private AuditLogService audit;
    @Mock private RequestIdAccessor requestIds;
    private HostsAppService service;

    @BeforeEach
    void setUp() {
        service = new HostsAppService(settings, audit, requestIds);
    }

    @Test
    void staleVersionCannotOverwriteHosts() {
        SystemSetting current = new SystemSetting(HostsAppService.SETTING_KEY,
                Map.of("content", "127.0.0.1 old.example"));
        when(settings.findBySettingKey(HostsAppService.SETTING_KEY)).thenReturn(Optional.of(current));

        assertThatThrownBy(() -> service.update(
                new HostsUpdateRequest("127.0.0.1 new.example", 1L), "admin",
                new AuditRequestContext(null, null)))
                .isInstanceOf(DomainConflictException.class);
        verify(settings, never()).saveAndFlush(any());
    }

    @Test
    void hostsUpdateStoresContentAndReturnsVersion() {
        SystemSetting current = new SystemSetting(HostsAppService.SETTING_KEY,
                Map.of("content", "127.0.0.1 old.example"));
        ReflectionTestUtils.setField(current, "id", 7L);
        when(settings.findBySettingKey(HostsAppService.SETTING_KEY)).thenReturn(Optional.of(current));

        var response = service.update(
                new HostsUpdateRequest("127.0.0.1 new.example\n", 0L), "admin",
                new AuditRequestContext("127.0.0.1", "test"));

        assertThat(response.content()).isEqualTo("127.0.0.1 new.example\n");
        assertThat(response.version()).isZero();
        assertThat(current.getValue().get("content")).isEqualTo("127.0.0.1 new.example\n");
        verify(settings).saveAndFlush(current);
        verify(audit).record(org.mockito.ArgumentMatchers.eq("admin"),
                org.mockito.ArgumentMatchers.eq("CLI_HOSTS_UPDATE"),
                org.mockito.ArgumentMatchers.eq("SYSTEM_SETTING"),
                org.mockito.ArgumentMatchers.eq(7L), org.mockito.ArgumentMatchers.eq(null),
                org.mockito.ArgumentMatchers.eq("127.0.0.1"),
                org.mockito.ArgumentMatchers.eq("test"), any());
    }

    @Test
    void invalidHostsContentIsRejected() {
        assertThatThrownBy(() -> service.update(
                new HostsUpdateRequest("300.0.0.1 invalid.example", 0L), "admin",
                new AuditRequestContext(null, null)))
                .isInstanceOf(DomainBadRequestException.class);
        verify(settings, never()).findBySettingKey(any());
    }
}
