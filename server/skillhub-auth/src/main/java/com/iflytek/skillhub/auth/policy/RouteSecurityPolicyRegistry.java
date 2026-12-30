package com.iflytek.skillhub.auth.policy;

import com.iflytek.skillhub.auth.token.ApiTokenScopes;
import java.util.List;
import java.util.Set;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import org.springframework.security.web.util.matcher.RequestMatcher;
import org.springframework.stereotype.Component;
import org.springframework.util.AntPathMatcher;

/**
 * Authoritative route-policy catalog shared by web security configuration,
 * API-token scope checks, and request-context projection.
 */
@Component
public class RouteSecurityPolicyRegistry {

    private static final String CLI_ORG = "/api/v1/cli/organizations/*/";
    private static final List<RouteAuthorizationPolicy> AUTHORIZATION_POLICIES = List.of(
            RouteAuthorizationPolicy.roles(HttpMethod.POST, "/api/v1/cli/organizations", "SUPER_ADMIN"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "members"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "roles"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "members"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "roles"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "environment/resolve"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "environment/profile"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "environment/assignment"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, CLI_ORG + "environment/profile"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, CLI_ORG + "environment/personal"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, CLI_ORG + "environment/assignment"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "access/check"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "access/requests"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "access/requests/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "access/requests"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "access/requests/*/delegate"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "access/requests/*/revoke"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "access/requests/*/approve"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "access/requests/*/reject"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "feedback/summary"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, CLI_ORG + "feedback/impact"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, CLI_ORG + "feedback/reports"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, CLI_ORG + "feedback/budgets"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/organizations"),
            RouteAuthorizationPolicy.authenticated(null, "/api/web/publications/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/updates/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.HEAD, "/updates/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v4/projects/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.HEAD, "/api/v4/projects/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/releases/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.HEAD, "/releases/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/*/*/-/raw/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.HEAD, "/*/*/-/raw/**"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/health"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/search"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/resolve/**"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/download/**"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/auth/providers"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/auth/methods"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/auth/me"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/auth/session/bootstrap"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/auth/direct/login"),
            RouteAuthorizationPolicy.permitAll(null, "/oauth2/authorization/**"),
            RouteAuthorizationPolicy.permitAll(null, "/login/oauth2/**"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/auth/local/**"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/auth/device/**"),
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/check"),
            RouteAuthorizationPolicy.permitAll(null, "/actuator/health"),
            RouteAuthorizationPolicy.permitAll(null, "/v3/api-docs/**"),
            RouteAuthorizationPolicy.permitAll(null, "/swagger-ui/**"),
            RouteAuthorizationPolicy.permitAll(null, "/.well-known/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/cli/dependency-sources"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/cli/dependency-proxy/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.HEAD, "/api/v1/cli/dependency-proxy/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/cli/hosts"),
            RouteAuthorizationPolicy.roles(null, "/actuator/prometheus", "SUPER_ADMIN", "AUDITOR"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/skills/*/star"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/v1/skills/*/star"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/v1/skills/*/star"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/skills/*/rating"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/v1/skills/*/rating"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/reviews"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/skills/*/reviews/me"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/v1/skills/*/reviews/me"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/v1/skills/*/reviews/me"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/skills/*/star"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/web/skills/*/star"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/web/skills/*/star"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/skills/*/rating"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/web/skills/*/rating"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/reviews"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/skills/*/reviews/me"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/web/skills/*/reviews/me"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/web/skills/*/reviews/me"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/versions"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/versions/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/versions/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/versions/*/files"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/versions/*/file"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/resolve"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/tags"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/labels"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/tags/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/tags/*/files"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/skills/*/*/tags/*/file"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/labels"),
            RouteAuthorizationPolicy.authenticated(null, "/api/v1/plugin-management/**"),
            RouteAuthorizationPolicy.authenticated(null, "/api/v1/mcp-management/**"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins/*/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins/*/*/versions"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins/*/*/versions/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins/*/*/versions/*/files"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins/*/*/versions/*/file"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins/*/*/versions/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/plugins/*/*/versions/*/install"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/mcp-servers"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/mcp-servers/*/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/mcp-servers/*/*/connection-profiles"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/mcp-servers/*/*/packages/*/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/catalog/search"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/versions"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/versions/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/versions/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/versions/*/files"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/versions/*/file"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/resolve"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/tags"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/labels"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/tags/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/tags/*/files"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/skills/*/*/tags/*/file"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/labels"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/suites/*/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/suites/*/*/labels"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/v1/suites/*/*/labels/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/v1/suites/*/*/labels/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/resources"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/me/suites"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/suites/*/*/versions"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.POST, "/api/v1/suites/*/*/install-plan"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/suites/member-candidates"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/versions"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/v1/suites/*/versions/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/versions/*/submit"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/versions/*/publish"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/versions/*/reopen"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/versions/*/yank"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/hide"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/restore"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/archive"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/*/unarchive"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/v1/suites/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/reviews/*/approve"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suites/reviews/*/reject"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suite-bundles/preview"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suite-bundles/previews/*/confirm"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/suite-bundles/operations/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suite-bundles/operations/*/cancel"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/suite-bundles/operations/*/retry"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/suites/*/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/suites/*/*/labels"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/web/suites/*/*/labels/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/web/suites/*/*/labels/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/resources"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/me/suites"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/web/suites/*/*/versions"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.POST, "/api/web/suites/*/*/install-plan"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/suites/member-candidates"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/versions"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.PUT, "/api/web/suites/*/versions/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/versions/*/submit"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/versions/*/publish"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/versions/*/reopen"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/versions/*/yank"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/hide"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/restore"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/archive"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/*/unarchive"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/web/suites/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/reviews/*/approve"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suites/reviews/*/reject"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suite-bundles/preview"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suite-bundles/previews/*/confirm"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/suite-bundles/operations/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suite-bundles/operations/*/cancel"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/web/suite-bundles/operations/*/retry"),
            RouteAuthorizationPolicy.roles(HttpMethod.DELETE, "/api/v1/skills/id/*", "SUPER_ADMIN"),
            RouteAuthorizationPolicy.roles(HttpMethod.DELETE, "/api/v1/skills/*/*", "SUPER_ADMIN"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/web/skills/id/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/web/skills/*/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/namespaces"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/namespaces/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/namespaces"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/web/namespaces/*"),
            // Guest details and direct downloads enforce per-application access in the software services.
            // Admin routes additionally enforce SOFTWARE_ADMIN via @PreAuthorize.
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/software/apps"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/software/apps/*/icon/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/software/apps/*"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/v1/software/packages/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.HEAD, "/api/v1/software/packages/*/download"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/software/categories"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/v1/software/packages/*/download-sessions"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/v1/software/downloads/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.HEAD, "/api/v1/software/downloads/*"),
            RouteAuthorizationPolicy.authenticated(null, "/api/v1/software-publishing/apps/**"),
            RouteAuthorizationPolicy.authenticated(null, "/api/v1/admin/software/**"),
            RouteAuthorizationPolicy.authenticated(null, "/api/v1/admin/**"),
            // Internal inspector task API: no user session exists here. The
            // SoftwareInspectorAuthFilter enforces the deployment-scoped shared
            // token (fail-closed); the security chain deliberately lets the
            // anonymous request through so the filter's 401 is authoritative.
            RouteAuthorizationPolicy.permitAll(null, "/api/v1/internal/software/**"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/cli/v1/auth/whoami"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.GET, "/api/cli/v1/namespaces/*/skills"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/cli/v1/skills/search"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/cli/v1/skills/*/*/resolve"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/cli/v1/skills/*/*/download"),
            RouteAuthorizationPolicy.permitAll(HttpMethod.GET, "/api/cli/v1/skills/*/*/versions/*/download"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.DELETE, "/api/cli/v1/skills/*/*"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/cli/v1/skills/*/publish"),
            RouteAuthorizationPolicy.authenticated(HttpMethod.POST, "/api/cli/v1/skills/*/publish/validate")
    );

    private static final List<ApiTokenPolicy> API_TOKEN_POLICIES = List.of(
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/cli/organizations", ApiTokenScopes.ORGANIZATION_CREATE),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "members", ApiTokenScopes.ORGANIZATION_MEMBERS),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "roles", ApiTokenScopes.ORGANIZATION_ROLES),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "members", ApiTokenScopes.ORGANIZATION_MEMBERS),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "roles", ApiTokenScopes.ORGANIZATION_ROLES),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/organizations", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "environment/resolve", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "environment/profile", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "environment/assignment", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.PUT, CLI_ORG + "environment/profile", ApiTokenScopes.ENVIRONMENT_MANAGE),
            ApiTokenPolicy.require(HttpMethod.PUT, CLI_ORG + "environment/personal", ApiTokenScopes.ENVIRONMENT_USE),
            ApiTokenPolicy.require(HttpMethod.PUT, CLI_ORG + "environment/assignment", ApiTokenScopes.ENVIRONMENT_MANAGE),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "access/check", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "access/requests", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "access/requests/*", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "access/requests", ApiTokenScopes.ENVIRONMENT_USE),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "access/requests/*/delegate", ApiTokenScopes.ENVIRONMENT_USE),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "access/requests/*/revoke", ApiTokenScopes.ENVIRONMENT_USE),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "access/requests/*/approve", ApiTokenScopes.ENVIRONMENT_MANAGE),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "access/requests/*/reject", ApiTokenScopes.ENVIRONMENT_MANAGE),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "feedback/summary", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.GET, CLI_ORG + "feedback/impact", ApiTokenScopes.ENVIRONMENT_READ),
            ApiTokenPolicy.require(HttpMethod.POST, CLI_ORG + "feedback/reports", ApiTokenScopes.ENVIRONMENT_USE),
            ApiTokenPolicy.require(HttpMethod.PUT, CLI_ORG + "feedback/budgets", ApiTokenScopes.ENVIRONMENT_MANAGE),
            ApiTokenPolicy.require(null, "/api/v1/software-publishing/apps/**", "software:publish"),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/software/apps", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/software/apps/*/icon/*", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/software/apps/*", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/software/packages/*/download", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.HEAD, "/api/v1/software/packages/*/download", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/software/categories", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/software/packages/*/download-sessions", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/software/downloads/*", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.require(HttpMethod.HEAD, "/api/v1/software/downloads/*", ApiTokenScopes.SOFTWARE_READ),
            ApiTokenPolicy.allow(null, "/api/v1/health"),
            ApiTokenPolicy.allow(null, "/api/v1/auth/providers"),
            ApiTokenPolicy.allow(null, "/api/v1/auth/methods"),
            ApiTokenPolicy.allow(null, "/api/v1/auth/me"),
            ApiTokenPolicy.allow(null, "/api/v1/auth/device/**"),
            ApiTokenPolicy.allow(null, "/api/v1/check"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/whoami"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/search"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/skills"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/skills/**"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/web/skills"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/web/skills/**"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/labels"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/plugins"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/plugins/**"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/mcp-servers"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/mcp-servers/**"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/catalog/search"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/web/labels"),
            ApiTokenPolicy.allow(HttpMethod.PUT, "/api/v1/skills/*/star"),
            ApiTokenPolicy.allow(HttpMethod.DELETE, "/api/v1/skills/*/star"),
            ApiTokenPolicy.allow(HttpMethod.PUT, "/api/v1/skills/*/rating"),
            ApiTokenPolicy.allow(HttpMethod.PUT, "/api/v1/skills/*/reviews/me"),
            ApiTokenPolicy.allow(HttpMethod.DELETE, "/api/v1/skills/*/reviews/me"),
            ApiTokenPolicy.allow(HttpMethod.PUT, "/api/web/skills/*/star"),
            ApiTokenPolicy.allow(HttpMethod.DELETE, "/api/web/skills/*/star"),
            ApiTokenPolicy.allow(HttpMethod.PUT, "/api/web/skills/*/rating"),
            ApiTokenPolicy.allow(HttpMethod.PUT, "/api/web/skills/*/reviews/me"),
            ApiTokenPolicy.allow(HttpMethod.DELETE, "/api/web/skills/*/reviews/me"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/namespaces"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/namespaces/*"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/web/namespaces"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/web/namespaces/*"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/suites/**"),
            ApiTokenPolicy.require(HttpMethod.PUT, "/api/v1/suites/*/*/labels/*", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/v1/suites/*/*/labels/*", "skill:publish"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/resources"),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/me/suites", "skill:read"),
            ApiTokenPolicy.allowRead(HttpMethod.POST, "/api/v1/suites/*/*/install-plan"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/versions", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.PUT, "/api/v1/suites/*/versions/*", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/versions/*/submit", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/versions/*/publish", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/versions/*/reopen", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/versions/*/yank", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/hide", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/restore", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/archive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suites/*/unarchive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/v1/suites/*", "skill:delete"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suite-bundles/preview", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suite-bundles/previews/*/confirm", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/v1/suite-bundles/operations/*", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suite-bundles/operations/*/cancel", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/suite-bundles/operations/*/retry", "skill:publish"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/web/suites/**"),
            ApiTokenPolicy.require(HttpMethod.PUT, "/api/web/suites/*/*/labels/*", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/web/suites/*/*/labels/*", "skill:publish"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/web/resources"),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/web/me/suites", "skill:read"),
            ApiTokenPolicy.allowRead(HttpMethod.POST, "/api/web/suites/*/*/install-plan"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/versions", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.PUT, "/api/web/suites/*/versions/*", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/versions/*/submit", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/versions/*/publish", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/versions/*/reopen", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/versions/*/yank", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/hide", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/restore", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/archive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suites/*/unarchive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/web/suites/*", "skill:delete"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suite-bundles/preview", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suite-bundles/previews/*/confirm", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.GET, "/api/web/suite-bundles/operations/*", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suite-bundles/operations/*/cancel", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/suite-bundles/operations/*/retry", "skill:publish"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/resolve/**"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/download"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/download/**"),
            ApiTokenPolicy.allow(null, "/.well-known/**"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/cli/dependency-sources"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/cli/dependency-proxy/**"),
            ApiTokenPolicy.allow(HttpMethod.HEAD, "/api/v1/cli/dependency-proxy/**"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/v1/cli/hosts"),
            ApiTokenPolicy.allow(null, "/actuator/health"),
            ApiTokenPolicy.allow(null, "/v3/api-docs/**"),
            ApiTokenPolicy.allow(null, "/swagger-ui/**"),
            ApiTokenPolicy.require(null, "/api/v1/tokens", "token:manage"),
            ApiTokenPolicy.require(null, "/api/v1/tokens/**", "token:manage"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/v1/skills/id/*", "skill:delete"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/v1/skills/*/*", "skill:delete"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/v1/skills/*/*/versions/*", "skill:delete"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/web/skills/*/*/versions/*", "skill:delete"),
            ApiTokenPolicy.require(HttpMethod.PUT, "/api/v1/skills/*/display", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/*/archive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/*/unarchive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.PUT, "/api/web/skills/*/display", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/*/archive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/*/unarchive", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/*/versions/*/withdraw-review", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/*/versions/*/withdraw-review", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/*/versions/*/rerelease", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/*/versions/*/rerelease", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/*/submit-review", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/*/submit-review", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/*/confirm-publish", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/*/confirm-publish", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/*/versions/*/yank", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/*/versions/*/yank", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/publish", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/skills/*/versions/*/security-audit/retry", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/web/skills/*/publish", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/v1/publish", "skill:publish"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/cli/v1/auth/whoami"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/cli/v1/namespaces/*/skills"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/cli/v1/skills/search"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/cli/v1/skills/*/*/resolve"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/cli/v1/skills/*/*/download"),
            ApiTokenPolicy.allow(HttpMethod.GET, "/api/cli/v1/skills/*/*/versions/*/download"),
            ApiTokenPolicy.require(HttpMethod.DELETE, "/api/cli/v1/skills/*/*", "skill:delete"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/cli/v1/skills/*/publish", "skill:publish"),
            ApiTokenPolicy.require(HttpMethod.POST, "/api/cli/v1/skills/*/publish/validate", "skill:publish")
    );

    /**
     * Authorization routes that intentionally have no API-token counterpart, keyed as
     * {@code "<METHOD|ANY> <pattern>"} to match {@link #routeKey(HttpMethod, String)}.
     *
     * <p>These are non-token surfaces: browser-session routes (the interactive login flows,
     * the admin console, skill deletion through the web surface) plus the internal
     * service-to-service inspector API, which authenticates with its own deployment-scoped
     * token header instead. Bearer tokens are deliberately rejected on exactly these routes
     * and nowhere else &mdash; anything else the authorization list opens must also be
     * reachable with a token holding the required scope.</p>
     */
    private static final Set<String> SESSION_ONLY_ROUTES = Set.of(
            "ANY /api/web/publications/**",
            "ANY /api/v1/auth/session/bootstrap",
            "ANY /api/v1/auth/direct/login",
            "ANY /api/v1/auth/local/**",
            "ANY /api/v1/admin/**",
            "ANY /api/v1/plugin-management/**",
            "ANY /api/v1/mcp-management/**",
            // Software administration remains session only.
            "ANY /api/v1/admin/software/**",
            // Internal inspector API: shared secret header, never a user token.
            "ANY /api/v1/internal/software/**",
            "POST /api/v1/suites/reviews/*/approve",
            "POST /api/v1/suites/reviews/*/reject",
            "POST /api/web/suites/reviews/*/approve",
            "POST /api/web/suites/reviews/*/reject",
            "DELETE /api/web/skills/id/*",
            "DELETE /api/web/skills/*/*"
    );

    private final AntPathMatcher pathMatcher = new AntPathMatcher();

    public List<RouteAuthorizationPolicy> authorizationPolicies() {
        return AUTHORIZATION_POLICIES;
    }

    /**
     * Resolves the first matching authorization policy for a request. Routes not
     * listed in the catalog follow Spring Security's authenticated fallback.
     */
    public AccessLevel accessLevel(String method, String path) {
        if (path == null) {
            return AccessLevel.AUTHENTICATED;
        }
        return AUTHORIZATION_POLICIES.stream()
                .filter(policy -> policy.matches(method, path, pathMatcher))
                .map(RouteAuthorizationPolicy::accessLevel)
                .findFirst()
                .orElse(AccessLevel.AUTHENTICATED);
    }

    /**
     * Authorization routes that are deliberately unreachable with an API token.
     */
    public Set<String> sessionOnlyRoutes() {
        return SESSION_ONLY_ROUTES;
    }

    /**
     * Stable key for a route in the authorization list, used to pair it with
     * {@link #sessionOnlyRoutes()}.
     */
    public static String routeKey(HttpMethod method, String pattern) {
        return (method == null ? "ANY" : method.name()) + " " + pattern;
    }

    /**
     * Returns the application-relative request path used by security policies.
     *
     * <p>When a reverse proxy supplies {@code X-Forwarded-Prefix}, Spring exposes
     * that external prefix through {@code getRequestURI()} while keeping the
     * application route in {@code getServletPath()}. Security filters must match
     * the latter or bearer authentication is skipped for sub-path deployments.</p>
     */
    public static String requestPath(HttpServletRequest request) {
        String servletPath = request.getServletPath();
        if (servletPath != null && !servletPath.isBlank()) {
            return servletPath;
        }
        return request.getRequestURI();
    }

    public ApiTokenAuthorizationDecision authorizeApiToken(String method, String path, Set<String> tokenScopes) {
        if (!isApiPath(path)) {
            return ApiTokenAuthorizationDecision.allow();
        }

        for (ApiTokenPolicy policy : API_TOKEN_POLICIES) {
            if (!policy.matches(method, path, pathMatcher)) {
                continue;
            }
            if (policy.requiredScope() == null) {
                return !policy.readOnly() && ApiTokenScopes.requiresExplicitWriteScope(tokenScopes)
                        ? ApiTokenAuthorizationDecision.unsupported(path)
                        : ApiTokenAuthorizationDecision.allow();
            }
            return tokenScopes.contains(policy.requiredScope())
                    ? ApiTokenAuthorizationDecision.allow()
                    : ApiTokenAuthorizationDecision.missingScope(policy.requiredScope());
        }

        return ApiTokenAuthorizationDecision.unsupported(path);
    }

    public boolean shouldIgnoreCsrf(String method, String path, String authorizationHeader) {
        return shouldIgnoreCsrf(method, path, authorizationHeader, false);
    }

    public boolean shouldIgnoreCsrf(String method, String path, String authorizationHeader, boolean hasSessionCookie) {
        // Internal service-to-service APIs carry no browser cookie, so CSRF is
        // inapplicable; the inspector filter authenticates those requests.
        if (path != null && path.startsWith("/api/v1/internal/")) {
            return true;
        }
        if (!hasSessionCookie && authorizationHeader != null && authorizationHeader.startsWith("Bearer ")) {
            return true;
        }
        if (path == null) {
            return false;
        }
        if (!"POST".equalsIgnoreCase(method)) {
            return false;
        }
        return "/api/v1/auth/device/code".equals(path)
                || "/api/v1/auth/device/token".equals(path);
    }

    public boolean shouldProjectRequestContext(String path) {
        return path != null && path.startsWith("/api/");
    }

    private boolean isApiPath(String path) {
        return shouldProjectRequestContext(path);
    }

    public record ApiTokenAuthorizationDecision(boolean allowed, String requiredScope, String message) {
        public static ApiTokenAuthorizationDecision allow() {
            return new ApiTokenAuthorizationDecision(true, null, null);
        }

        public static ApiTokenAuthorizationDecision missingScope(String requiredScope) {
            return new ApiTokenAuthorizationDecision(false, requiredScope, "Missing API token scope: " + requiredScope);
        }

        public static ApiTokenAuthorizationDecision unsupported(String path) {
            return new ApiTokenAuthorizationDecision(false, null, "API token cannot access endpoint: " + path);
        }
    }

    public enum AccessLevel {
        PERMIT_ALL,
        AUTHENTICATED,
        ROLE_PROTECTED
    }

    public record RouteAuthorizationPolicy(HttpMethod method, String pattern, AccessLevel accessLevel, String[] roles) {
        public static RouteAuthorizationPolicy permitAll(HttpMethod method, String pattern) {
            return new RouteAuthorizationPolicy(method, pattern, AccessLevel.PERMIT_ALL, new String[0]);
        }

        public static RouteAuthorizationPolicy authenticated(HttpMethod method, String pattern) {
            return new RouteAuthorizationPolicy(method, pattern, AccessLevel.AUTHENTICATED, new String[0]);
        }

        public static RouteAuthorizationPolicy roles(HttpMethod method, String pattern, String... roles) {
            return new RouteAuthorizationPolicy(method, pattern, AccessLevel.ROLE_PROTECTED, roles);
        }

        public RequestMatcher toRequestMatcher() {
            return method == null
                    ? new AntPathRequestMatcher(pattern)
                    : new AntPathRequestMatcher(pattern, method.name());
        }

        boolean matches(String requestMethod, String requestPath, AntPathMatcher matcher) {
            if (method != null && (requestMethod == null || !method.name().equalsIgnoreCase(requestMethod))) {
                return false;
            }
            return matcher.match(pattern, requestPath);
        }
    }

    private record ApiTokenPolicy(HttpMethod method, String pattern, String requiredScope, boolean readOnly) {
        static ApiTokenPolicy allow(HttpMethod method, String pattern) {
            return new ApiTokenPolicy(method, pattern, null, HttpMethod.GET.equals(method) || HttpMethod.HEAD.equals(method));
        }

        static ApiTokenPolicy allowRead(HttpMethod method, String pattern) {
            return new ApiTokenPolicy(method, pattern, null, true);
        }

        static ApiTokenPolicy require(HttpMethod method, String pattern, String requiredScope) {
            return new ApiTokenPolicy(method, pattern, requiredScope, false);
        }

        boolean matches(String requestMethod, String requestPath, AntPathMatcher matcher) {
            if (method != null && (requestMethod == null || !method.name().equalsIgnoreCase(requestMethod))) {
                return false;
            }
            return matcher.match(pattern, requestPath);
        }
    }
}
