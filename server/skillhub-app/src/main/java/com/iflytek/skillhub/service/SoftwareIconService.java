package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.audit.AuditLogService;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException;
import com.iflytek.skillhub.domain.software.SoftwareApplicationRepository;
import com.iflytek.skillhub.dto.software.SoftwareAppAdminSummaryResponse;
import com.iflytek.skillhub.observability.RequestIdAccessor;
import com.iflytek.skillhub.repository.SoftwareCatalogQueryRepository;
import com.iflytek.skillhub.storage.ObjectStorageService;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.UUID;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

@Service
public class SoftwareIconService {
    private static final Logger log = LoggerFactory.getLogger(SoftwareIconService.class);
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int MAX_SIDE = 2048;
    private static final int ICON_SIDE = 256;
    private final SoftwareApplicationRepository applications;
    private final SoftwareCatalogQueryRepository catalog;
    private final ObjectStorageService storage;
    private final AuditLogService audit;
    private final RequestIdAccessor requestId;

    public SoftwareIconService(SoftwareApplicationRepository applications, SoftwareCatalogQueryRepository catalog,
                               ObjectStorageService storage, AuditLogService audit, RequestIdAccessor requestId) {
        this.applications = applications;
        this.catalog = catalog;
        this.storage = storage;
        this.audit = audit;
        this.requestId = requestId;
    }

    public byte[] read(Long id, String version, boolean authenticated, boolean administrator) throws IOException {
        var app = applications.findById(id).orElseThrow(() -> missing(id));
        if ((!administrator && !app.isVisibleInCatalog(authenticated)) || !version.equals(app.getIconVersion())) {
            throw missing(id);
        }
        try (var input = storage.getObject(app.getIconObjectKey())) {
            return input.readAllBytes();
        }
    }

    @Transactional
    public SoftwareAppAdminSummaryResponse update(Long id, MultipartFile file, String actorId, AuditRequestContext context) {
        byte[] png = file == null ? null : normalize(file);
        var app = applications.findLockedById(id).orElseThrow(() -> missing(id));
        String previous = app.getIconVersion() == null ? null : app.getIconObjectKey();
        app.replaceIcon(png == null ? null : UUID.randomUUID().toString().replace("-", ""), actorId);
        String next = app.getIconObjectKey();
        // Every replacement has a unique key. Rollback must keep the last committed image available.
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                String unused = status == STATUS_COMMITTED ? previous : status == STATUS_ROLLED_BACK ? next : null;
                if (unused == null) return;
                try {
                    storage.deleteObject(unused);
                } catch (RuntimeException failure) {
                    log.warn("Could not remove unused software icon for application {}", id, failure);
                }
            }
        });
        if (png != null) storage.putObject(next, new ByteArrayInputStream(png), png.length, "image/png");
        applications.save(app);
        audit.record(actorId, png == null ? "software.app.icon.reset" : "software.app.icon.update",
                "SOFTWARE_APP", id, requestId.current(), context.clientIp(), context.userAgent(), null);
        return catalog.getAdminSummary(id);
    }

    // Check dimensions before decoding, then re-encode just the pixels. Never serve the submitted bytes.
    static byte[] normalize(MultipartFile file) {
        if (file.isEmpty() || file.getSize() > MAX_BYTES) throw invalid();
        try (var stream = file.getInputStream(); var input = new MemoryCacheImageInputStream(stream)) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw invalid();
            var reader = readers.next();
            try {
                String format = reader.getFormatName();
                if (!"png".equalsIgnoreCase(format) && !"jpeg".equalsIgnoreCase(format)) throw invalid();
                reader.setInput(input, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width > MAX_SIDE || height > MAX_SIDE || width < 1 || height < 1) throw invalid();
                double scale = Math.min(1d, (double) ICON_SIDE / Math.max(width, height));
                var icon = new BufferedImage(Math.max(1, (int) Math.round(width * scale)),
                        Math.max(1, (int) Math.round(height * scale)), BufferedImage.TYPE_INT_ARGB);
                var graphics = icon.createGraphics();
                try {
                    graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
                    graphics.drawImage(reader.read(0), 0, 0, icon.getWidth(), icon.getHeight(), null);
                } finally {
                    graphics.dispose();
                }
                var output = new ByteArrayOutputStream();
                ImageIO.write(icon, "png", output);
                return output.toByteArray();
            } finally {
                reader.dispose();
            }
        } catch (IOException | IllegalArgumentException malformed) {
            throw invalid();
        }
    }

    private static DomainBadRequestException invalid() {
        return new DomainBadRequestException("error.software.icon.invalid");
    }

    private static DomainNotFoundException missing(Long id) {
        return new DomainNotFoundException("error.software.app.notFound", id);
    }
}
