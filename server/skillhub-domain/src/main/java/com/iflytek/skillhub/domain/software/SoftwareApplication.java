package com.iflytek.skillhub.domain.software;

import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Clock;
import java.time.Instant;
import org.hibernate.annotations.SQLRestriction;

/**
 * A software application in the software center. Applications are a
 * platform-level collection and carry no namespace ownership; the slug is
 * unique inside the software center only.
 */
@Entity
@Table(name = "software_application")
@SQLRestriction("deleted_at is null")
public class SoftwareApplication {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 100)
    private String slug;

    @Column(nullable = false, length = 200)
    private String name;

    @Column(columnDefinition = "TEXT")
    private String description;

    @Column(name = "icon_object_key", length = 512)
    private String iconObjectKey;

    @Column(name = "category_code", length = 64)
    private String categoryCode;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private SoftwareApplicationStatus status;

    // Updated atomically by the repository. Profile edits must never write a stale counter.
    @Column(name = "download_count", nullable = false, updatable = false)
    private Long downloadCount = 0L;

    @Column(name = "update_download_count", nullable = false, updatable = false)
    private Long updateDownloadCount = 0L;

    @Column(name = "guest_access_enabled", nullable = false)
    private boolean guestAccessEnabled;

    @Column(name = "cli_command", length = 64)
    private String cliCommand;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    @Version
    @Column(name = "entity_version", nullable = false)
    private long entityVersion;

    @Column(name = "created_by", length = 128)
    private String createdBy;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_by", length = 128)
    private String updatedBy;

    @Column(name = "updated_at")
    private Instant updatedAt;

    protected SoftwareApplication() {
    }

    public SoftwareApplication(String slug, String name, String description,
                               String iconObjectKey, String categoryCode, String createdBy) {
        this.slug = slug;
        this.name = name;
        this.description = description;
        this.iconObjectKey = legacyIconKey(iconObjectKey);
        this.categoryCode = categoryCode;
        this.createdBy = createdBy;
        this.status = SoftwareApplicationStatus.DRAFT;
    }

    @PrePersist
    protected void onCreate() {
        Instant now = Instant.now(Clock.systemUTC());
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    protected void onUpdate() {
        updatedAt = Instant.now(Clock.systemUTC());
    }

    public void updateProfile(String name, String description, String iconObjectKey, String categoryCode) {
        this.name = name;
        this.description = description;
        if (getIconVersion() == null) {
            this.iconObjectKey = legacyIconKey(iconObjectKey);
        }
        this.categoryCode = categoryCode;
    }

    private static String legacyIconKey(String key) {
        if (key != null && key.startsWith("software-icons/")) {
            throw new DomainBadRequestException("error.software.icon.invalid");
        }
        return key;
    }

    public void markDeleted(String actorId, Instant now) {
        status = SoftwareApplicationStatus.TAKEN_DOWN;
        guestAccessEnabled = false;
        deletedAt = now;
        updatedBy = actorId;
    }

    public void publish() {
        this.status = SoftwareApplicationStatus.PUBLISHED;
    }

    public void takeDown() {
        this.status = SoftwareApplicationStatus.TAKEN_DOWN;
    }

    /**
     * Restores a taken-down application to published state. Independently
     * taken-down packages are not affected by this transition.
     */
    public void restore() {
        this.status = SoftwareApplicationStatus.PUBLISHED;
    }

    public Long getId() {
        return id;
    }

    public String getSlug() {
        return slug;
    }

    public String getName() {
        return name;
    }

    public String getDescription() {
        return description;
    }

    /** Only keys issued for this application may be served or reclaimed as icons. */
    public String getIconVersion() {
        String prefix = "software-icons/" + id + "/";
        if (iconObjectKey == null || !iconObjectKey.startsWith(prefix)) return null;
        String file = iconObjectKey.substring(prefix.length());
        return file.matches("[0-9a-f]{32}[.]png") ? file.substring(0, 32) : null;
    }

    public void replaceIcon(String version, String actorId) {
        if (version != null && !version.matches("[0-9a-f]{32}")) {
            throw new DomainBadRequestException("error.software.icon.invalid");
        }
        iconObjectKey = version == null ? null : "software-icons/" + id + "/" + version + ".png";
        updatedBy = actorId;
    }

    public String getIconObjectKey() {
        return iconObjectKey;
    }

    public String getCategoryCode() {
        return categoryCode;
    }

    public SoftwareApplicationStatus getStatus() {
        return status;
    }

    public Long getDownloadCount() {
        return downloadCount;
    }

    public long getUpdateDownloadCount() {
        return updateDownloadCount;
    }

    public long getManualDownloadCount() {
        return downloadCount - updateDownloadCount;
    }

    public boolean isGuestAccessEnabled() {
        return guestAccessEnabled;
    }

    public void setGuestAccessEnabled(boolean enabled, String actorId) {
        guestAccessEnabled = enabled;
        updatedBy = actorId;
    }

    public boolean isVisibleInCatalog(boolean authenticated) {
        return status == SoftwareApplicationStatus.PUBLISHED && (authenticated || guestAccessEnabled);
    }

    public String getCliCommand() {
        return cliCommand;
    }

    /** A portable executable basename, never a shell fragment, path or launcher alias. */
    public void setCliCommand(String command, String actorId) {
        if (command != null && (!command.matches("[a-z][a-z0-9_-]{0,63}")
                || command.matches("con|prn|aux|nul|com[0-9]|lpt[0-9]|xthub|xthub-cli|astronhub"))) {
            throw new DomainBadRequestException("error.software.app.cliCommandInvalid");
        }
        cliCommand = command;
        updatedBy = actorId;
    }

    public long getEntityVersion() {
        return entityVersion;
    }

    public String getCreatedBy() {
        return createdBy;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public String getUpdatedBy() {
        return updatedBy;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedBy(String updatedBy) {
        this.updatedBy = updatedBy;
    }
}
