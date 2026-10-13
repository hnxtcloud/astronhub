package com.iflytek.skillhub.domain.software;

import java.util.List;

/** Runtime node/worker capability constraints applied to every policy publication and preview. */
public interface SoftwarePolicyCapabilityValidator {
    List<SoftwarePolicyConfig.Violation> validateExpansion(SoftwarePolicyConfig current, SoftwarePolicyConfig candidate);
}
