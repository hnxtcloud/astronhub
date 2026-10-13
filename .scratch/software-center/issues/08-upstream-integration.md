# 集成最新 main 并保留软件中心行为

Parent: ../map.md
Type: implementation
Status: done
Assignee: integration_merger
Blocked by:
Spec: ../spec.md

## Work

在隔离 integration 分支合并 main a3c7e940，解决冲突并重新生成 OpenAPI 类型，保留套件等上游功能与软件中心入口；不修改原工作区合并现场。

## Verification seams

沿用用户已定稿规格 §9/§10 的公开管理/门户 API、传输存储 SPI、inspector 任务协议与用户界面行为。断言可观察结果，不新增未经讨论的私有方法测试。

## Resolution

Merged upstream main a3c7e940 into codex/software-center-integration, preserving Suite/plugin/MCP and software routes, session policies and translations. Upstream replaces the separate promotion/report menu links with its review center; software administration links remain.

Renumbered software migrations from V47–V49 to V67–V69 because upstream already occupies V47–V66. Updated the migration test and deployment reference. This is the pre-release integration sequence; an environment that already applied the old software migrations needs an explicit migration-history reconciliation before upgrade.

Regenerated schema.d.ts using the merged backend's /v3/api-docs exported by CapabilityCatalogIntegrationTest and openapi-typescript, without manual generated-file edits.

Validation: Maven reactor compile/test-compile passed; CapabilityCatalogIntegrationTest API export passed; SoftwareCenterMigrationH2Test, RouteSecurityPolicyRegistryTest and AdminUserAppServiceTest passed; frontend typecheck passed. Native PostgreSQL migration and staging validation remain for the final verification ticket (no PostgreSQL/Docker service currently available). API export test emitted an existing background cleanup NPE because test-profile policy seed is absent; forwarded to policy ticket owner.
Frontend focused verification: all 26 tests passed across user-menu, router and layout suites. Migration version uniqueness and OpenAPI software/Suite/plugin endpoint presence checks passed.
