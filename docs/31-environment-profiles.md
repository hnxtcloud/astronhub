# 从新组织到可执行的研发环境

服务端先应用 V94 至 V96 数据迁移。用户使用现有平台账号和 CLI 登录。所有账号 ID 均为字符串，例如 `"000123"`。不要将令牌写入示例文件。管理账号使用受控环境提供的 `ASTRONHUB_TOKEN`，用完后切回成员自己的凭证。组织管理的令牌范围相互独立，角色和令牌范围都必须满足。

## 1. 配置组织和成员

下表列出每个操作所需的权限。新组织只产生初始负责人。负责人可在组织内给自己添加成员管理员角色，再添加其他成员。

| 命令 | 组织或平台角色 | 显式令牌范围 |
|---|---|---|
| `org create` | 平台 SUPER_ADMIN | organization:create |
| `org grant`、`org revoke-role` | ORG_OWNER | organization:roles |
| `org roles` | ORG_OWNER 或 ORG_AUDITOR | organization:roles |
| `org add`、`org suspend`、`org reactivate` | MEMBER_ADMIN | organization:members |
| `org member` | ORG_OWNER、MEMBER_ADMIN 或 ORG_AUDITOR | organization:members |
| `env list`、`env resolve` | 有效成员 | environment:read |
| `env assignment`、`env assign` | MEMBER_ADMIN | 查询用 environment:read，写入用 environment:manage |
| `env profile`、`env set` | ORG_OWNER 管理共享方案，成员管理自己的个人方案 | 查询用 environment:read，共享方案写入用 environment:manage，个人写入用 environment:use |

平台管理员可执行以下命令，记下返回的 `data.id`，替换后文的 `ORG_ID`。如组织已存在，成员可用 `astronhub org list --json` 获取组织 ID。所有 `org` 写操作均可将 `--yes` 换成 `--dry-run` 做本地预览。

```sh
astronhub org create --slug engineering --name "研发中心" --user OWNER_USER_ID --yes --json
```

切换到负责人凭证，授予成员管理角色。角色名称是组织管理权限，岗位名称另行维护。成员管理员只能把正常启用的现有平台账号加入组织。

```sh
astronhub org grant --org ORG_ID --user OWNER_USER_ID --role MEMBER_ADMIN --yes --json
astronhub org roles --org ORG_ID --user OWNER_USER_ID --json
astronhub org add --org ORG_ID --user USER_ID --yes --json
astronhub org member --org ORG_ID --user USER_ID --json
```

## 2. 维护部门、岗位和项目

先查询当前映射，将返回的 `assignment` 对象作为编辑基础。首次写入使用 `revision: 0`，后续使用返回的修订号。版本冲突返回 HTTP 409，重新读取后再合并。以下示例保存为 `assignment.json`。

```json
{"userId":"USER_ID","revision":0,"department":"工程部","position":"developer","projects":["atlas"]}
```

```sh
astronhub env assignment --org ORG_ID --user USER_ID --json
astronhub env assign --org ORG_ID --file assignment.json --yes --json
```

部门来自有效成员记录。省略 `department` 时保留已有部门，传空字符串可清除。岗位和项目按成员关系保存，写入时提交完整列表。岗位可为空，每人可加入多个项目，一次仅选择一个已分配项目。成员调岗、换部门或变更项目后会使旧授权失效。

## 3. 制作环境方案

从企业到个人按下表顺序合并。相同的资源 `id` 由后层替换前层，`mandatory` 保留最先命中的强制项并保护对应来源。合并后每项都有 `origin`，包含层级、键和修订号。项目方案只在显式选择项目时生效。需覆盖所有成员的要求放在企业层。

| layer | key | 可配置内容 |
|---|---|---|
| ENTERPRISE | 省略 | 企业基线和禁止来源 |
| DEPARTMENT | 精确的部门名称 | 部门工具 |
| POSITION | 岗位键 | 岗位常用资源 |
| PROJECT | 项目键 | 项目版本和依赖 |
| PERSONAL | 省略 | 仅本人使用的普通资源 |

先查询企业方案，保存返回的 `profile` 对象并编辑。以下 `enterprise.json` 假设内网已发布相应软件和 Skill。替换为真实坐标和可用版本。

```json
{
  "layer": "ENTERPRISE",
  "revision": 0,
  "resources": [
    {"id":"node","ref":"runtime:node@22.14.0","from":"software:node","mandatory":true},
    {"id":"review","ref":"skill:@engineering/review","needs":["node"],"approvalRequired":true},
    {"id":"quarantine","ref":"software:retired-client","denied":true}
  ]
}
```

```sh
astronhub env profile --org ORG_ID --layer enterprise --json
astronhub env set --org ORG_ID --file enterprise.json --yes --json
astronhub env profile --org ORG_ID --layer position --key developer --json
```

- `ref` 使用规范坐标。支持 skill、plugin、mcp、software、runtime、tool。插件和 MCP 需指定 `agent`。运行时和工具的 `from` 指向真实软件来源。
- 可用精确版本或 `range` 规定兼容范围，实际解析结果及摘要写入锁。每份方案最多 200 项，合并后仍须通过项目依赖、宿主、版本和平台校验。
- `approvalRequired` 按实际来源检查。即使把受限软件作为工具安装，仍需相同授权。禁止来源按无版本坐标生效，优先于审批。禁止项本身不会作为安装目标，命中禁止来源的计划整体停止。
- 个人方案不能声明强制、审批或禁止规则。清空某层时提交当前修订号和空 `resources`。配置不接受任意命令及明文密钥，MCP 可引用 `bearerEnv` 变量名。

## 4. 执行、验证和处置

切换到实际成员凭证。在新项目目录执行以下命令。已存在普通项目时，请先核对资源并将需要保留的项转入相应方案，初始化命令不会覆盖项目文件。

```sh
astronhub env resolve --org ORG_ID --project-key atlas --json
astronhub init --project --org ORG_ID --project-key atlas
astronhub plan --json
astronhub setup --yes --json
astronhub doctor --project --json
```

受管项目的本地清单使用 `organization: {id: ORG_ID, project: atlas}` 和空 `resources`。缺少审批时，读取 `details.blocked` 中的 `source`，按[访问申请与委托](32-environment-access.md)处理。安装前重新核对成员、审批和当前环境。命中禁止规则时，先由管理员评估替换或移除受影响的依赖。方案改变后使用 `plan --refresh` 预览，再确认 `sync --refresh --yes`。锁文件包含实际版本、完整性摘要、方案摘要和本地验证所需的声明，不含原始账号 ID、审批理由或令牌。锁随成员和平台变化，受管项目宜按工作区分别保存。

使用[回执与影响分析](34-environment-feedback.md)查受影响的版本和依赖。可通过设置 `denied`、撤销授权、停用成员或撤销管理角色处置。先通过 `org member` 或 `org roles` 获取对应的成员 ID 或绑定 ID。停用和恢复使用成员 ID。不能直接停用仍持有负责人角色的成员，也不能撤销最后一位负责人。

```sh
astronhub org suspend --org ORG_ID --membership MEMBERSHIP_ID --yes
astronhub org reactivate --org ORG_ID --membership MEMBERSHIP_ID --yes
astronhub org revoke-role --org ORG_ID --binding BINDING_ID --yes
```

组织策略约束通过受管清单执行的项目。撤销后不自动清除已有文件，普通项目和直接安装仍遵循原市场权限。需要禁止全站获取某个版本时，应同时使用原资源域的下架、隐藏或撤回机制。离线检查只验证本地状态，不能代表当前授权。受管项目不能导出为绕过在线复核的离线包。
