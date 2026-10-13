package com.iflytek.skillhub.dto.software;

import java.util.List;

/** Software inspector queue and registered worker availability. */
public record SoftwareInspectorHealthResponse(long activePolicyRevision, long pendingTasks,
        List<SoftwareInspectorWorkerResponse> workers) { }
