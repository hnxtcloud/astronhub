package com.iflytek.skillhub.domain.software;

import java.time.Instant;

public interface SoftwareUpdateDownloadRepository {
    int insertIfAbsent(String fingerprint, Instant expiresAt);

    void deleteIfExpired(String fingerprint, Instant now);

    void deleteExpired(Instant now);
}
