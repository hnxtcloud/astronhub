# 企业内网软件中心：上传、识别与下载决策地图

Labels: wayfinder:map
Status: resolved
Tracker: local-markdown

## Destination

明确 AstronHub（星枢）软件中心第一版的产品边界、领域模型、上传识别和内网下载规则，形成足以交接实现的决策集合。完成条件是所有子票已解决、范围内无待明确问题；本地图不承担功能开发。

## Notes

- 用户已明确：管理员上传常用应用，用户在内网通过浏览器查找和下载；重点为 Windows 与 Linux 安装包，包含 CentOS 使用场景；上传时需要自动分析版本。
- 用户已同意先做网页下载中心，再按需要扩展系统软件源。自动识别、人工确认和格式范围等细节现已由对应决策票逐项确认。
- 产品使用现有 CONTEXT.md 中的 AstronHub（星枢）名称。软件中心不直接复用 Skill 包协议、Plugin Distribution 或 Agent Capability 定义。
- 既有需求讨论作为建图依据，不重复需求访谈；HITL 票均依据用户实际答复解决，不替用户作答。
- 每次继续先读取本图，再按 issues/ 文件编号选择 open、未认领且所有阻塞票 resolved 的首个子票；先设 Status: claimed 并记录 Assignee，再开展工作。
- 每票一个文件；Blocked by 使用本目录票编号，空值表示无阻塞。问题在 Question，结论追加到 Answer，讨论追加到 Comments。解决后设 resolved，并在本图 Decisions so far 添加标题链接及一句摘要。
- 每次会话最多解决一个非 research 票。建立地图的会话不解决 HITL 票。研究结论提供事实，不代替管理员确认流程等产品决策。
- 后续会话使用 wayfinder、grilling 和 domain-modeling；外部事实核验使用 research，界面交互试验使用 prototype。实现交接时再使用仓库开发、模块、API、前端和测试技能。
- 跟踪器约定：本目录 map.md 是唯一地图，issues/ 是子票；此处不列未关闭票，查询目录获取 frontier。未配置外部跟踪器，使用技能默认 local-markdown；可通过 /setup-matt-pocock-skills 更改。
- [实现交接规格](spec.md) 已按用户“补齐后台动态配置后按推荐定稿”的授权定稿。全部子票已解决；当前仅完成规划，实施需后续开发任务启动。

## Decisions so far

- [确定实现边界与第一版验收标准](issues/07-architecture-handoff.md)：独立软件领域、隔离解析与双存储传输，后台版本化动态策略及多实例/故障验收，交接规格已定稿。
- [确定应用和安装包的发布、下架与保留规则](issues/06-publication-governance.md)：管理员手动发布，下架拒绝新请求且清除推荐，历史包保留，超级管理员删除留审计；第一版不强制恶意软件扫描。
- [确定大文件上传与内网下载的使用约束](issues/05-transfer-lifecycle.md)：默认 5 GiB 单文件与 500 GiB 配额，分片续传及受控断点下载，临时文件分级清理，以 20 路下载验收。
- [确定自动识别结果的确认与失败处理流程](issues/04-inspection-confirmation.md)：四类安装包自动预填、压缩包人工填写，管理员确认后进入发布；元数据失败可补齐，必要文件校验失败不可绕过。
- [确定应用、软件版本与平台安装包的归属规则](issues/03-release-identity.md)：应用下按软件版本归并多平台安装包，保留原始包版本和包修订，由管理员确认归属并按适配条件推荐。
- [确定软件中心的访问范围与管理权限](issues/02-catalog-access.md)：登录后全员访问，独立软件管理员可兼任原角色，仅超级管理员授予职责或永久删除；软件中心独立导航与搜索。
- [核验 Windows 与 Linux 安装包静态元数据识别能力](issues/01-package-metadata-evidence.md)：已确认 MSI/EXE/DEB/RPM 静态解析依据及候选工具，保留完整包版本，区分启动器与载荷架构，兼容性仍需另行确认；AppImage 与归档格式未承诺支持。

## Not yet specified

- 无。范围内产品与架构问题已解决，实际安装包样本、实现正确性和性能由交接规格中的实施验收验证，不作为未完成规划。

## Out of scope

- 本次地图不实现代码、不部署服务、不创建实施 PR。
- 第一版不承担终端远程安装、强制更新、设备管理，也不提供 APT/YUM/DNF/WinGet/Chocolatey 软件源。
- 不自动抓取互联网软件、不自动镜像依赖、不保证单个 RPM/DEB 在完全离线环境可独立安装。
- 不扩展为移动应用分发平台；macOS 和移动端不在当前明确的第一版目标中。
- 运行策略支持后台动态调整；数据库连接、存储目标迁移、凭据、容器和代理硬限制的自动热切换不在本次范围，后台展示其约束。

