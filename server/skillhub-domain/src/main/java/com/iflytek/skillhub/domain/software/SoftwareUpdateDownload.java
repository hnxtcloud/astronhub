package com.iflytek.skillhub.domain.software;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;

/** Temporary identity shared by all installer requests for one anonymous update. */
@Entity
@Table(name = "software_update_download")
public class SoftwareUpdateDownload {
    public static final Duration WINDOW = Duration.ofHours(24);

    @Id
    @Column(length = 64)
    private String fingerprint;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    protected SoftwareUpdateDownload() { }

    public static String fingerprint(Long releaseId, String address, String userAgent) {
        String identity = releaseId + "\n" + address + "\n" + (userAgent == null ? "" : userAgent);
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(identity.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
