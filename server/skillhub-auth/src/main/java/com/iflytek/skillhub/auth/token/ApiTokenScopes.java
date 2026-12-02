package com.iflytek.skillhub.auth.token;

import java.util.Set;

/**
 * Default self-service API token profile.
 */
public final class ApiTokenScopes {

    public static final Set<String> READ_ONLY_SKILL_SCOPES = Set.of("skill:read");
    public static final String DEFAULT_USER_SCOPE_JSON =
            "[\"skill:read\",\"skill:publish\",\"skill:delete\"]";

    private ApiTokenScopes() {
    }
}
