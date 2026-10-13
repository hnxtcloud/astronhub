# 补齐多实例配置能力与状态

Parent: ../map.md
Type: implementation
Status: done
Assignee: implement_node_capabilities
Blocked by: none
Spec: ../spec.md

## Work

落实 spec.md §10 的后端节点运行状态：持久化节点最近报告的配置修订和部署硬上限，管理设置读模型显示在线/过期状态；预校验和保存按可服务节点共同能力判断，能力未知、不一致或过期时拒绝扩大对应限制。与解析 worker 注册能力（09）和策略扩展校验接口（10）衔接，不提供凭据或部署参数热修改。

## Verification seams

通过公开设置 API 验证两实例不同硬上限取共同范围、过期/未知能力拒绝扩大、合法调低仍可执行、更新和回滚均受同一校验；界面展示当前服务/worker 修订及报告时间。不用静态配置值冒充节点实际状态。

## Context

真实 PostgreSQL 16 已执行 V1–V69；发现下载会话 updated_at 缺列，10 的 V70 负责补齐。09 预留 V72 用于 worker 注册；本票若需迁移使用 V73。先完成10已有传输和删除修复，再由独立实现子代理处理本票。


## Implementation evidence

- V73 persists backend node IDs, deployment-declared request-body caps, last-seen timestamps and reported policy revisions. Stable IDs are wired into Compose and Pod metadata in K8s/Helm. The task reports every 5 seconds; reports expire after 15 seconds. Reports use the authoritative database revision, with no policy admission cache.
- The existing shared policy capability extension validates preview, update and rollback against all persisted node reports. Unknown/stale nodes block expansion; legal decreases remain valid. Different known caps use the common supported range. Report and retirement transactions share the policy publication lock.
- SUPER_ADMIN may retire only stale nodes with a mandatory reason; the audit retains identity, last report, revision and capability. Retirement cannot erase a live node. Stable identities upsert on restart.
- Settings and validation responses include current used/reserved bytes and candidate available/excess capacity. Lowering quota below committed usage is permitted and explained, without deleting packages or cancelling admitted work. Read-only settings users see current usage.
- UI shows node revision/capacity/last report, current usage, preview impact, retirement controls and four configuration groups. Durations use the actual 32-bit bounds; byte minima use human units, unknown upper bounds are not replaced by JavaScript numeric sentinels, and chunk ranges use current reported common capabilities.

## Validation

TDD at the approved HTTP settings seam: absent nodes handler failed first, then passed; expansion preview incorrectly accepted 32 MiB across 64/16 MiB nodes, then rejected after implementation; absent retirement and impact output failed before their implementation.

- `mvnw.cmd -pl skillhub-app -am test -Dtest=SoftwareNodeSettingsApiTest,SoftwareSettingsControllerTest,SoftwarePolicyIntegrationTest -Dsurefire.failIfNoSpecifiedTests=false -DargLine=-Xmx512m`: 18 tests passed.
- Final additional stable-node/revision and common-range cases: `SoftwareNodeSettingsApiTest`, 8 tests passed (19 distinct backend cases across the above classes).
- Vitest node health + settings interaction suite: 11 tests passed, including restricted retirement controls, usage-impact rendering and accurate input maxima.
- Frontend type checking and scoped ESLint recorded in worktree `.scratch/node-typecheck-final-1g.log` and `.scratch/node-eslint-final.log`; 512 MiB TypeScript invocation exhausted heap, retried with 1 GiB.
- Real PostgreSQL migration, final OpenAPI regeneration and overall review remain integration ticket 12 gates. No generated schema was hand-edited.

See `docs/software-center-node-capabilities.md` for deployment and operation semantics.
