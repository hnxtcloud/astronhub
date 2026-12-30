# MCP 发布侧实现(doc 25 Slice 5/6 落地)

本文记录 MCP 目录发布侧(条目/修订/连接模板的创建、审核、治理)的实现,
权威状态模型见 `docs/25-astronhub-capability-platform-design.md`。消费侧
(统一目录搜索、详情页、连接模板复制)此前已上线,发布条目经审核后自动
出现在既有读路径中,读侧代码零改动。

## 管理已有服务

「MCP 服务」支持按名称、标识或命名空间跨页搜索，并可按目录状态筛选。打开「仅看待审核」后，详情只展示待审核修订。新建草稿修订时，可复用当前已发布修订的连接模板。本地包使用自动生成的模板，不提供手工复用和编辑。

可编辑的草稿有改动时，点击「提交审核」或「直接发布草稿」会先保存当前表单。保存失败时保留输入并停止后续操作。删除草稿前需要确认服务名和修订号。

## 本地包发布与安装

发布中心选择「MCP → 本地 MCP 包」。已有条目在「MCP 服务」里选择「发布新版本」，可沿用已有的坐标和权限。一个条目同一时间只能保留一份草稿或待审核修订。上传的文件会原样交付，务必移除数据库、凭证、私钥和个人配置。

- npm 上传包含 `package/package.json` 和 JS 启动入口的标准 TAR、TGZ 或 TAR.GZ，可附带依赖包。若存在 `package/server.json`，使用其名称预填标识。多个 bin 指向相同脚本时自动合并。多个不同入口需要填写相对 `package/` 的路径。普通文件和目录之外的扩展 TAR 记录不支持。依赖按名称平铺，同一名称只能有一个版本，版本范围在安装时检查。
- DBX 0.4.142 的 Windows x64 示例使用主包 `dbx-app-mcp-server-0.4.142.tgz` 和依赖包 `@dbx-app-mcp-win32-x64-0.4.142.tgz`。只有启动器时界面会列出可选平台。补充目标平台即可提交，其他平台不自动联网补包。
- Python 上传主 Wheel 和依赖 Wheel，入口是 console script 名。安装端需要 Python 和 pip，按本地 Wheel 解析依赖。
- 自包含 Node.js ZIP 可直接上传，例如 OCR 的 `release/ocr-mcp-node.zip`。系统会识别包内的 `ocr-mcp-node/dist/ocr-mcp.mjs`，多入口时手工指定一个相对路径。CLI 0.6.1 及以上使用本机 Node.js 22+ 启动，不读取示例配置里的绝对路径。不要上传源码目录或个人 `.env`。安装后按终端提示在个人配置目录填写 `.env` 的 `OCR_API_KEY`，将文档放入同级 `input`。输入、结果与密钥在升级和卸载后保留。重启客户端后可通过工具列表检查接入，调用识别需要访问内网 OCR 服务并可能消耗额度。
- 原生程序上传一个 EXE 或 ZIP。ZIP 自动识别唯一可执行文件，多入口时指定相对路径。只安装可信来源的可执行文件。
- 总请求受站点和反向代理限制。默认最大请求 100 MB，最多 64 个文件，解包上限 512 MiB。服务端只做静态检查，不执行包内代码。审核人应核对源文件、摘要、平台和启动入口。

审核通过后，当前可见修订的包由 xthub 对象存储直接提供，不需要发布至外部 npm 或 Python 仓库。详情页选择客户端，用 xthub CLI 0.6.0 及以上版本建立一次性本机授权，点击安装。也可复制直接安装命令。CLI 使用自己的站点凭据，校验长度和 SHA-256，写入宿主配置。详见 [CLI 安装指南](../cli/astronhub/README.md#本地-mcp-安装包)。重新加载客户端后再检查工具是否可用。DBX 可在「设置 → MCP」选择允许的连接并优先使用只读模式，随后检查 `dbx_list_connections`。

## 为什么设置显示后目录仍然为空

管理页新建的条目通常只有草稿，发布中心首次提交的条目会等待审核。先看管理页的最新修订状态。草稿需提交，待审核由命名空间管理员、所有者或平台审核人处理。已发布后还需处于活跃状态且未隐藏。取消隐藏不改变审核状态和可见范围。默认私有，如需共享，选择「可见范围与目录管理」调整范围。新版本待审核时目录仍指向旧版。

## 状态机与不变量

- 修订状态:`DRAFT → PENDING_REVIEW → PUBLISHED / REJECTED`;无 YANKED。
- 已发布修订不可变;再次编辑产生新草稿修订,发布期间旧版持续可见。
- 每个条目同时至多存在一个活跃草稿(`DRAFT`/`PENDING_REVIEW`)。
- 可见性不绕过审核:`PRIVATE/NAMESPACE_ONLY` 条目同样必须审核后发布。
- 密钥变量只存占位符:secret 变量禁止 `defaultValue`,HTTP 端点模板必须
  以 `${NAME}` 形式引用;STDIO 密钥经生成的 env 映射在客户端绑定,
  命令模板不要求占位符。凭据值从不入库、不打日志、不进索引。

## REST 路由(`/api/v1/mcp-management`)

| 方法与路径 | 说明 |
|---|---|
| `POST /packages/inspect` | 校验 multipart 主包和依赖，返回预览、入口、缺失依赖和支持的平台，不持久化 |
| `POST /packages` | 重新校验并按新条目或现有条目提交本地包修订 |
| `GET /entries?page&size&pendingReview` | 管理列表;`pendingReview=true` 需审核身份 |
| `POST /entries` | 创建条目及首个修订（可选 `serverJson` 导入）。传入 `submitForReview=true` 时同时提交审核。 |
| `GET /entries/{id}` | 条目详情(含修订历史与权限标记) |
| `PATCH /entries/{id}` | 更新 displayName/summary |
| `POST /entries/{id}/revisions` | 创建修订（profiles 和/或 serverJson）。传入 `submitForReview=true` 时同时提交审核。 |
| `GET /revisions/{id}` / `PUT /revisions/{id}` / `DELETE /revisions/{id}` | 修订读/改/删(改删仅 DRAFT) |
| `POST /revisions/{id}/submit` / `withdraw` | 提交审核 / 撤回 |
| `POST /revisions/{id}/approve` / `reject` | 审核通过(重指 latestRevisionId)/ 驳回(notes 必填) |
| `POST /revisions/{id}/direct-publish` | SUPER_ADMIN 直发 |
| `POST /entries/{id}/governance` | HIDE/SHOW/ARCHIVE/RESTORE/VISIBILITY,reason 必填 |

路由在 `RouteSecurityPolicyRegistry` 注册为 authenticated 且 SESSION_ONLY
(仅会话 Cookie,禁 API token),与 plugin-management 一致。
创建并提交在同一事务中完成，提交校验失败时会回滚创建操作。省略 `submitForReview` 时创建草稿。

## 权限矩阵

| 操作 | MEMBER(成员) | 命名空间 ADMIN/OWNER | MCP_ADMIN | SUPER_ADMIN |
|---|---|---|---|---|
| 创建条目/草稿、提交、撤回 | ✓(本命名空间) | ✓ | ✓ | ✓ |
| 编辑条目元数据、维护草稿 | owner-with-membership | ✓ | ✓ | ✓ |
| 审核(approve/reject,含待审收件箱) | ✗ | ✓ | ✓ | ✓ |
| 直发 direct-publish | ✗ | ✗ | ✗ | ✓ |
| 治理 HIDE/SHOW/ARCHIVE/RESTORE | ✗ | ✓(可维护者) | ✓ | ✓ |
| 调整可见性 VISIBILITY | owner-with-membership | ✓ | ✗ | ✓ |

`McpActor`(domain 层)集中判定;视图携带 `canManage/canReview/canGovern`,
前端据此显隐操作。

## server.json 导入字段映射(`ServerJsonImportParser`)

| server.json 字段 | 映射结果 |
|---|---|
| `name`/`title`/`description` | displayName/summary 预填,原始文档全文存 `source_snapshot` |
| `remotes[type=streamable-http/http]` | `STREAMABLE_HTTP` 端点模板 |
| `remotes[type=sse]` | `LEGACY_HTTP_SSE` 端点模板 |
| `remotes[其他类型]` | 跳过(可后补 CUSTOM) |
| `packages[registry_type=npm]` | STDIO:`npx -y id@version` |
| `packages[registry_type=pypi]` | STDIO:`uvx id@version` |
| `package_arguments` | 位置/命名参数展开为 arguments |
| `environment_variables` 无 value | 变量(required 按声明,secret=true) |
| 凭据形名字 + 字面 value(key/token/secret/password/credential) | 仍建 secret 变量,**值丢弃**,validationHint 注明 |
| 非凭据字面 value | 非密钥 defaultValue |
| URL 中 `${VAR}` 占位 | 模板变量(凭据形名字标 secret) |

解析失败返回 `error.mcp.importInvalid`(400);原文始终按 JSON 快照保存,
`source_kind=SERVER_JSON`,手工条目为 `MANUAL`。

## 前端

- 发布中心 `/dashboard/publish?tab=MCP` 可输入 Streamable HTTP 地址或导入
  `server.json`，核对名称和命名空间后一次提交审核。管理页的「发布新版本」会预选现有条目。
- 管理页 `/dashboard/mcp-servers`(requireAuth,侧边栏「MCP 服务」):
  创建表单(namespace/slug/visibility/server.json 粘贴或上传)、条目列表、
  修订面板(模板编辑器 + `buildMcpClientConfiguration` 实时预览)、
  提交/撤回/审核/直发/治理按视图权限标记显隐。hooks 见
  `web/src/features/mcp/mcp-management-api.ts`。
- 插件详情页新增「MCP 组件清单」:解析 distribution `inventoryJson` 的
  `resources.mcpServers`(路径/内联)与 `files` 中的 `.mcp.json`/`mcp.json`,
  让用户在安装前看到本机会获得哪些 MCP 服务;无 MCP 组件时整段不渲染。

## 测试与文档

- 域单测:`McpEntryRevisionTest`、`McpCatalogWorkflowTest`(状态机、
  校验矩阵、一人一草稿、直发与治理)。
- 解析单测:`ServerJsonImportParserTest`(映射、凭据值永不持久化、坏文档)。
- 集成测试:`McpManagementIntegrationTest`(权限矩阵、slug 冲突 409、
  生命周期、旧版持续可见、待审收件箱、治理)。
- `web/e2e/capabilities-zh.spec.ts` 的 MCP 用例仍只覆盖读路径;M01–M03
  fixtures 说明已随本变更更新,写路径由后端集成测试保证。
