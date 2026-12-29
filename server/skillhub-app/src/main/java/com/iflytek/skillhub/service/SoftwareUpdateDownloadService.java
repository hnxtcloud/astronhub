package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.software.SoftwareApplicationRepository;
import com.iflytek.skillhub.domain.software.SoftwareUpdateDownload;
import com.iflytek.skillhub.domain.software.SoftwareUpdateDownloadRepository;
import com.iflytek.skillhub.domain.software.SoftwareUpdateRelease;
import java.time.Clock;
import java.time.Instant;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SoftwareUpdateDownloadService {
    private final SoftwareUpdateDownloadRepository downloads;
    private final SoftwareApplicationRepository applications;
    private final Clock clock;

    public SoftwareUpdateDownloadService(SoftwareUpdateDownloadRepository downloads,
            SoftwareApplicationRepository applications, Clock clock) {
        this.downloads = downloads;
        this.applications = applications;
        this.clock = clock;
    }

    @Transactional
    public void record(SoftwareUpdateRelease release, String address, String userAgent) {
        String key = SoftwareUpdateDownload.fingerprint(release.getId(), address, userAgent);
        Instant now = clock.instant();
        downloads.deleteIfExpired(key, now);
        if (downloads.insertIfAbsent(key, now.plus(SoftwareUpdateDownload.WINDOW)) == 1) {
            applications.incrementUpdateDownloadCount(release.getApplicationId());
        }
    }

    @Scheduled(fixedDelayString = "PT1H", initialDelayString = "PT1H")
    @Transactional
    public void cleanup() {
        downloads.deleteExpired(clock.instant());
    }
}
