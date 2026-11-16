package com.iflytek.skillhub.domain.software;

import java.util.List;
import java.util.Optional;

/** Durable reports survive process restarts and require explicit retirement after scale down. */
public interface SoftwareServiceNodeRepository {
    SoftwareServiceNode save(SoftwareServiceNode node);
    Optional<SoftwareServiceNode> findById(String nodeId);
    List<SoftwareServiceNode> findAll();
    void deleteById(String nodeId);
}
