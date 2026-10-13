package com.iflytek.skillhub.domain.software;

import java.util.List;
import java.util.Optional;

/** Durable authenticated inspector capability reports. */
public interface SoftwareInspectorWorkerRepository {
    SoftwareInspectorWorker save(SoftwareInspectorWorker worker);
    Optional<SoftwareInspectorWorker> findById(String workerId);
    List<SoftwareInspectorWorker> findAll();
    void deleteById(String workerId);
}
