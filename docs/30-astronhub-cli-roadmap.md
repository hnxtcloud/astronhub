# AstronHub 内网应用市场实施与验收

CLI 是本地执行入口，供终端用户、Agent 和其他客户端集成。Web 保留市场与管理功能。沿用各领域的审核、可见性和版本规则，模型接入已有 New API，知识接入已有 WeKnora。按以下顺序交付，每项以实现和验证为准。

本次交付包括 V1 至 V4 源码、CLI 0.1.0 内网安装包和验收脚本。实机与企业现场联调单独保留待验。部署组织功能需要配套服务端及 V94 至 V96 数据迁移。安装包没有自动发布到企业仓库。

## V1 统一消费

- [x] 统一坐标、目录搜索和详情查询。支持 Skill、Plugin、MCP 与 Software，保留裸包名的 Node 安装语义。
- [x] 软件读取令牌与下载会话，站点隔离、包选择、大小及 SHA-256 校验。ZIP、TAR.GZ 便携包的安装、更新检查、替换与卸载，本地变更保护。
- [x] 接入 TAR.XZ、独立 EXE、MSI、NSIS、Inno、DEB、RPM、DMG 适配。原生安装需显式确认，保留安装记录及恢复材料，区分进程返回、安装身份与业务可用性。
- [x] DEB、RPM 在断网临时容器中完成安装、升级、异常恢复、卸载。Windows 完成 MSI 元数据读取、系统状态查询、独立 EXE 文件管理和安装适配器测试。
- [ ] [Windows MSI、NSIS、Inno](37-windows-acceptance.md) 及 [macOS DMG](35-dmg-acceptance.md) 的完整实机安装、升级失败恢复与卸载验收。Windows 预览自检已通过，macOS 仅在非 Mac 环境验证脚本语法及默认跳过行为。
- [x] Skill、Plugin、MCP 和 Software 支持带类型坐标、安装预览、清单、更新、卸载、诊断和修复。保留分组命令、非交互模式和 JSON 错误。批量更新显式确认，部分失败返回非零退出码。
- [x] 使用打包产物和测试发行包，在隔离用户目录中验证 Codex、Claude Code、Pi 插件注册、更新、状态读回和移除。Pi 额外验证缺失注册的修复。MCP 覆盖 Codex TOML 和 Claude Code 项目 JSON 的读写、修复、本地变更保护、更新及卸载，Codex 额外通过原生命令读回。配置状态不表示远端服务已通过连通性验证。

## V2 内网研发环境

- [x] 复用软件市场安装并选择 Node、Python、Java 和 CLI 工具。已用两个真实 Node 版本、Python 和 Java 的便携包验证切换、执行和移除。CLI 自身仍需 Node 22 及以上。
- [x] 服务端依赖源发现、本机与环境变量覆盖、匿名探测。用隔离的本地源测试 npm、pnpm、pip、uv、Maven 和 Go 的原生调用。
- [x] 项目资源依赖排序、版本和平台校验、离线缺失清单。项目语言依赖继续由原生包管理器解析。
- [x] 项目级 astronhub.yaml、astronhub.lock、init、setup、sync、doctor、repair。已验证从空清单初始化、重复执行、循环依赖、版本范围、摘要不一致、部分失败后按锁恢复、项目工具版本隔离。

## V3 AI 原生消费

- [x] New API 模型列表、详情、按端点选择、宿主配置、目录检查、显式推理探测与额度查询。模拟接口通过，使用 Codex 0.172.0 在隔离目录加载独立配置。
- [x] WeKnora 知识库列表、详情、按端点连接和限定知识库的检索。模拟接口验证权限撤销、重定向拒绝和跨库结果拦截。
- [ ] 在企业实际部署版本联调两个服务，核对模型支持的端点、可见模型和额度、知识库权限及搜索结果。参见[企业联调脚本和准备条件](36-enterprise-ai-acceptance.md)。未连接企业实站，脚本默认跳过，启用后不主动发起推理。
- [x] Agent 定义、打包及分发，声明式工作流导入与顺序调用，企业 Web 和 API 服务目录。复用 Skill 名称前缀、命名空间与发布审核。已用测试注册表验证提交、读取和分发，工作流支持 search 与 respond。
- [x] MCP stdio 服务与结构化 CLI 共用业务逻辑。按任务检索与排序、项目解析、预览、执行和验证。默认只读，可在启动时开启项目执行，核对本会话已预览的计划。
- [x] CLI 支持访问申请、状态和操作。MCP 默认只读，可查询方案和申请状态。单独启用 `--allow-request` 并确认后才能提交申请，`--allow-apply` 不授予申请权限。

## V4 组织治理

- [x] [组织与环境方案](31-environment-profiles.md)支持 CLI 创建组织、角色授予和撤销、成员添加与停用恢复。已有平台账号通过有效成员关系绑定部门、岗位和项目。
- [x] 企业、部门、岗位、项目和个人方案按顺序合并，保留来源，优先执行强制版本和来源禁用规则。测试覆盖跨组织、岗位变更、成员停用、同名 Skill 和 MCP 目标冲突。受管项目安装前联网复核，离线只验证本地状态。
- [x] [申请、审批与委托](32-environment-access.md)限定来源坐标、install 操作和有效期。只允许一层委托。覆盖拒绝自批、并发审批、撤销原授权后委托失效、安装前撤权后零下载。资源原有的访问和可见性规则仍生效。
- [x] [普通项目离线分发](33-offline-distribution.md)支持来源签名、依赖检查及补齐、独立审核签名、断网安装和验证。语言包管理器依赖仍需单独准备源。
- [x] [部署与使用回执](34-environment-feedback.md)覆盖安装结果、失败分类、版本分布、使用事件、依赖关系和变更影响。汇总最近 30 天的回执，达到聚合上限时返回 `truncated`。
- [x] 组织策略、版本锁、审计、来源禁用和撤权已接通。支持许可席位、超限提醒和成本中心估算。统计依赖成员回执，不自动扣费或强制阻断超额安装。策略作用于受管项目，撤销不自动删除已装文件。

## 验证入口

| 检查 | 实测结果 |
|---|---|
| CLI 类型检查、ESLint 和完整测试 | 59 个文件共 604 项通过 |
| 解压 ZIP 再取出 npm 包，用实际 Node 入口验证 | 9 个文件共 39 项通过。17 个交付文件的 SHA-256 一致，发布脚本仅做 dry-run |
| 服务端定向回归 | 111 项通过，覆盖令牌、软件读取、组织权限、发布查询、依赖源、OpenAPI 和回执。未运行全部后端测试 |
| 临时 PostgreSQL 16 | 从空库完成 96 个迁移，77 项定向测试通过。与上一项有重叠。使用解包后的 CLI、真实 HTTP 及独立用户令牌验证从新组织到审批、撤销、停用和恢复 |
| Linux 系统包 | 最终打包入口在断网临时容器完成 DEB 和 RPM 生命周期验证 |
| 生成类型 | 由 Springdoc 实际 HTTP 契约生成，Web TypeScript 检查通过 |

用 `bun run prepare:astronhub-intranet` 在 `cli` 下构建 ZIP。包内 `cli/scripts` 含四份验收脚本，`docs` 含组织与使用指南。源码应用时以工作区已有改动为准，独立补丁用于基线为 `0ef454be` 的其他干净检出。补丁和发行 ZIP 不含企业凭据。

命令使用和安装限制见 [CLI 使用说明](../cli/astronhub/README.md)。CLI 集成测试位于 `cli/test/integration/astronhub-command.test.ts` 和 `cli/test/integration/astronhub-environment.test.ts`。通过 `ASTRONHUB_TEST_ENTRY` 指向构建后的 Node 入口。可设置 `ASTRONHUB_TEST_HOSTS=codex,claude-code,pi` 和 `ASTRONHUB_TEST_MANAGERS=pip,uv,maven,go` 启用对应的真实工具验证。设置 `ASTRONHUB_TEST_PROGRAMS` 为含两个 Node 版本、Python 和 Java 便携包的目录，文件名格式为 `名称@版本.tgz`。
