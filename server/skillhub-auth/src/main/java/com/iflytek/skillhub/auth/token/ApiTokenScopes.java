package com.iflytek.skillhub.auth.token;

import java.util.Set;

/**
 * Default self-service API token profile.
 */
public final class ApiTokenScopes {

    public static final String SOFTWARE_READ = "software:read";
    public static final String ENVIRONMENT_READ = "environment:read";
    public static final String ENVIRONMENT_USE = "environment:use";
    public static final String ENVIRONMENT_MANAGE = "environment:manage";
    public static final String ORGANIZATION_CREATE = "organization:create";
    public static final String ORGANIZATION_MEMBERS = "organization:members";
    public static final String ORGANIZATION_ROLES = "organization:roles";
    private static final Set<String> EXPLICIT_WRITES_ONLY = Set.of(
            "skill:read", SOFTWARE_READ, ENVIRONMENT_READ, ENVIRONMENT_USE, ENVIRONMENT_MANAGE,
            ORGANIZATION_CREATE, ORGANIZATION_MEMBERS, ORGANIZATION_ROLES);
    public static final String DEVICE_SCOPE_JSON =
            "[\"skill:read\",\"skill:publish\",\"skill:delete\",\"" + SOFTWARE_READ
                    + "\",\"" + ENVIRONMENT_READ + "\",\"" + ENVIRONMENT_USE + "\"]";
    public static final String DEFAULT_USER_SCOPE_JSON =
            "[\"skill:read\",\"skill:publish\",\"skill:delete\"]";

    public static boolean requiresExplicitWriteScope(Set<String> scopes) {
        return !scopes.isEmpty() && EXPLICIT_WRITES_ONLY.containsAll(scopes);
    }

    private ApiTokenScopes() {
    }
}
