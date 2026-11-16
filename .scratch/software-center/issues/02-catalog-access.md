# 确定软件中心的访问范围与管理权限

Parent: ../map.md
Labels: wayfinder:grilling
Type: grilling
Mode: HITL
Status: resolved
Assignee: codex
Blocked by:

## Question

应用目录和下载是否必须登录？所有员工可见还是按组织/Namespace 限制？哪些管理员可创建应用、上传包、发布、下架和删除，是否设独立软件管理员？软件中心与现有导航、分类、搜索的关系是什么？基于现有账号/RBAC事实提出建议，但不能默认沿用 Skill Admin 权限。

## Comments

### 2026-09-28：开始访问与权限决策

用户要求推进到实现前。已认领本票，并发起仓库权限/导航事实核查；通过交互问题收集以下选择，尚未收到答案，不视为已批准：

1. 推荐登录后全体用户可浏览和下载；备选匿名浏览但下载登录，或按团队/命名空间限制。
2. 推荐 SUPER_ADMIN 与独立 SOFTWARE_ADMIN 管理；备选仅 SUPER_ADMIN，或沿用 SKILL_ADMIN。
3. 推荐独立导航、分类和搜索；备选另外接入全站聚合搜索。

用户答复后继续核对权限边界（包括角色授予与删除权限），再记录 Answer。当前没有最终决策，不关闭本票。

### 仓库事实核查（只读）

- `server/skillhub-app/src/main/resources/db/migration/V46__astronhub_plugin_mcp_catalog.sql:125` 已有 PLUGIN_ADMIN/MCP_ADMIN 扩展先例；`RbacService.java:35` 读取角色集合，`:49` 处理超级管理员。新增软件管理员有扩展点，尚未实现。
- `server/skillhub-app/src/main/java/com/iflytek/skillhub/service/AdminUserAppService.java:84` 的 updateUserRole 在 `:96` 删除全部旧绑定，再保存单一新角色；`web/src/pages/admin/users.tsx:107` 也按首个角色编辑。如要求一人兼任技能与软件管理员，必须明确是否把多角色分配纳入范围，不能只加角色选项。
- `server/skillhub-auth/src/main/java/com/iflytek/skillhub/auth/policy/RouteSecurityPolicyRegistry.java:20` 及后续规则对既有发现/下载入口 permitAll；软件中心要求登录时需独立规则。既有 Skill 的业务可见性另由 VisibilityChecker 控制。
- `server/skillhub-domain/src/main/java/com/iflytek/skillhub/domain/namespace/NamespaceService.java:143` 已有 OWNER/ADMIN 管理规则，但软件归属命名空间尚未决定。
- `web/src/app/layout.tsx:66` 已有 Catalog/Plugin/MCP 导航；`CONTEXT.md` 的 Catalog Search 当前只聚合 Skill/Plugin/MCP。软件进入聚合搜索需显式扩大其定义。

上述为实现事实，不是产品决定。等待当前三项选择，再追问仅由答案触发的权限边界。

### 用户确认：前三项按推荐

用户回复“按推荐”，明确确认：

- 软件中心目录与下载均需登录，登录用户可浏览已发布软件并下载；第一版不按团队/Namespace 划分访问范围。
- SUPER_ADMIN 与独立 SOFTWARE_ADMIN 负责软件管理，不向 SKILL_ADMIN 自动授予软件管理权。
- 使用独立软件中心导航、分类和搜索，不在第一版接入 Catalog Search 聚合。

尚需确认角色授予/兼任与永久删除权限。推荐仅超级管理员授予/撤销 SOFTWARE_ADMIN，作为可叠加职责且不移除既有角色；软件管理员负责日常管理和下架，永久删除由超级管理员执行。上述补充建议尚未获确认。

### 用户确认：补充权限边界按推荐

用户再次回复“按推荐”，确认软件管理员的授予/撤销、角色兼任和永久删除权限。以下 Answer 为本票最终结论，前述待确认文字保留为历史记录。

## Answer

- 目录、详情、搜索与安装包下载都要求登录；全体登录用户可访问已发布内容，第一版不按组织/Namespace 限制。未发布内容仅管理者可访问。
- SUPER_ADMIN 与独立 SOFTWARE_ADMIN 管理应用及安装包，包括创建、上传、发布和下架。其他管理员角色不自动获得软件管理权。
- 仅 SUPER_ADMIN 可授予或撤销 SOFTWARE_ADMIN。该职责允许叠加在已有角色上，不能因授予/撤销而删除既有角色。实施须调整相关分配操作并验证旧角色编辑路径不会意外抹除该职责，也不能经由 USER_ADMIN 绕过授予限制。
- 永久删除仅 SUPER_ADMIN 可执行并保留审计；删除的保留期、范围和链接失效行为由“确定应用和安装包的发布、下架与保留规则”细化。
- 软件中心有独立导航、分类和搜索，不加入第一版 Catalog Search。
- 验收覆盖匿名访问拒绝、登录用户访问已发布内容、软件管理员日常管理、非超级管理员无法授予职责或永久删除、角色叠加及撤销不影响原有职责。
