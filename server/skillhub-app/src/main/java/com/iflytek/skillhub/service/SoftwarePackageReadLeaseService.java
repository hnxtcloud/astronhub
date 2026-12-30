package com.iflytek.skillhub.service;

import com.iflytek.skillhub.domain.software.*;
import com.iflytek.skillhub.domain.shared.exception.DomainBadRequestException;
import com.iflytek.skillhub.storage.software.SoftwareTransferStorage;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.Clock;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Service;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionTemplate;

/** Renewable durable leases protect streams across backend nodes and recover after a node crash. */
@Service
public class SoftwarePackageReadLeaseService {
    private final SoftwarePackageRevisionRepository packages;
    private final SoftwareApplicationRepository applications;
    private final SoftwarePackageReadLeaseRepository leases;
    private final SoftwareTransferStorage storage;
    private final TransactionTemplate transactions;
    private final Clock clock;
    private final ConcurrentHashMap<String, InputStream> active = new ConcurrentHashMap<>();

    public SoftwarePackageReadLeaseService(SoftwarePackageRevisionRepository packages,
            SoftwarePackageReadLeaseRepository leases, SoftwareTransferStorage storage, SoftwareApplicationRepository applications,
            TransactionTemplate transactions, Clock clock) {
        this.applications = applications; this.packages = packages; this.leases = leases; this.storage = storage;
        this.transactions = transactions; this.clock = clock;
    }

    public InputStream open(Long packageId, long offset, long length, boolean inspection) {
        return open(packageId, offset, length, inspection, true);
    }

    public InputStream openForGuestDownload(Long packageId, long offset, long length) {
        return open(packageId, offset, length, false, false);
    }

    private InputStream open(Long packageId, long offset, long length, boolean inspection, boolean authenticated) {
        String token = UUID.randomUUID().toString();
        java.util.concurrent.atomic.AtomicReference<InputStream> opened = new java.util.concurrent.atomic.AtomicReference<>();
        try {
            InputStream stream = transactions.execute(tx -> {
                var applicationId = packages.findApplicationIdById(packageId).orElseThrow();
                // Governance and stream admission share the application -> package lock order.
                var application = applications.findLockedById(applicationId).orElseThrow(() ->
                        new com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException(
                                "error.software.package.notFound", packageId));
                var revision = packages.findLockedById(packageId).orElseThrow();
                if (!inspection && !application.isVisibleInCatalog(authenticated)) {
                    if (!authenticated) {
                        throw new com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException(
                                "error.software.package.notFound", packageId);
                    }
                    throw new com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException(
                            "error.software.app.notFound", application.getId());
                }
                if (revision.getStatus() == SoftwarePackageStatus.DELETING || revision.getStatus() == SoftwarePackageStatus.DELETED
                        || (!inspection && revision.getStatus() != SoftwarePackageStatus.PUBLISHED)) {
                    throw new com.iflytek.skillhub.domain.shared.exception.DomainNotFoundException("error.software.package.notFound", packageId);
                }
                leases.save(new SoftwarePackageReadLease(token, packageId, Instant.now(clock).plusSeconds(120)));
                var admittedStream = storage.readRange(revision.getObjectKey(), offset, length);
                opened.set(admittedStream);
                // Guest links have no session. Only a stream starting at byte zero starts a download.
                if (!authenticated && offset == 0) {
                    applications.incrementDownloadCount(applicationId);
                }
                return admittedStream;
            });

            active.put(token, stream);
            return new FilterInputStream(stream) {
                private boolean closed;
                @Override public void close() throws IOException {
                    if (closed) { return; }
                    closed = true;
                    try { super.close(); }
                    finally { active.remove(token); transactions.executeWithoutResult(tx -> leases.deleteById(token)); }
                }
            };
        } catch (RuntimeException failure) {
            if (opened.get() != null) { try { opened.get().close(); } catch (IOException ignored) { } }
            transactions.executeWithoutResult(tx -> leases.deleteById(token));
            throw failure;
        }
    }

    @Scheduled(fixedDelay = 10000, initialDelay = 10000)
    public void renewReaders() {
        active.forEach((id, stream) -> {
            try {
                transactions.executeWithoutResult(tx -> {
                    var lease = leases.findById(id).orElseThrow();
                    var revision = packages.findLockedById(lease.getPackageRevisionId()).orElseThrow();
                    if (revision.getStatus() == SoftwarePackageStatus.DELETED) {
                        throw new IllegalStateException("Package already deleted");
                    }
                    // Never revive an expired lease after deletion may have started.
                    if (!lease.getExpiresAt().isAfter(Instant.now(clock))) { throw new IllegalStateException("Reader lease expired"); }
                    lease.renew(Instant.now(clock).plusSeconds(120)); leases.save(lease);
                });
            } catch (RuntimeException failure) {
                active.remove(id);
                try { stream.close(); } catch (IOException ignored) { }
            }
        });
    }
}
