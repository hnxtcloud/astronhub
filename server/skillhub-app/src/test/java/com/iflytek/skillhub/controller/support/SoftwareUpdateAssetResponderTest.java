package com.iflytek.skillhub.controller.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIOException;
import static org.mockito.Mockito.*;

import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.software.SoftwareReleaseAsset;
import com.iflytek.skillhub.domain.software.SoftwareUpdateRelease;
import com.iflytek.skillhub.repository.SoftwareUpdateReadQueryRepository.AssetTarget;
import com.iflytek.skillhub.service.SoftwareUpdateDownloadService;
import com.iflytek.skillhub.storage.software.SoftwareTransferStorage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class SoftwareUpdateAssetResponderTest {
    private final SoftwareTransferStorage storage = mock(SoftwareTransferStorage.class);
    private final SoftwareUpdateDownloadService downloads = mock(SoftwareUpdateDownloadService.class);
    private final SoftwareUpdateAssetResponder responder =
            new SoftwareUpdateAssetResponder(storage, mock(AuditLogService.class), downloads);
    private final MockHttpServletRequest request = new MockHttpServletRequest("GET", "/app.zip");
    private final MockHttpServletResponse response = new MockHttpServletResponse();
    private final AssetTarget target = new AssetTarget(mock(SoftwareUpdateRelease.class),
            new SoftwareReleaseAsset(1L, "app.zip", "INSTALLER", 2L, "object", 4, "digest", "checksum"));

    @BeforeEach
    void setup() {
        when(target.release().getPublishedAt()).thenReturn(Instant.EPOCH);
        when(storage.objectSize("object")).thenReturn(4L);
    }

    @Test
    void truncatedLastRangeDoesNotCountEvenAfterEarlierRangesWereWritten() {
        request.addHeader("Range", "bytes=0-0,2-3");
        when(storage.readRange("object", 0, 1)).thenReturn(new ByteArrayInputStream(new byte[]{1}));
        when(storage.readRange("object", 2, 2)).thenReturn(new ByteArrayInputStream(new byte[]{3}));
        assertThatIOException().isThrownBy(() -> responder.respond(target, request, response));
        verifyNoInteractions(downloads);
    }

    @Test
    void counterFailureDoesNotCorruptInstallerResponse() throws IOException {
        byte[] installer = {1, 2, 3, 4};
        when(storage.readRange("object", 0, 4)).thenReturn(new ByteArrayInputStream(installer));
        doThrow(new IllegalStateException("counter unavailable")).when(downloads)
                .record(target.release(), request.getRemoteAddr(), null);
        responder.respond(target, request, response);
        verify(downloads).record(target.release(), request.getRemoteAddr(), null);
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getContentAsByteArray()).isEqualTo(installer);
    }
}
