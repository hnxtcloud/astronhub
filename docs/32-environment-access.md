# 组织环境访问申请与委托

组织环境中的 `approvalRequired` 规则可以要求成员先获得安装授权。使用 `astronhub env resolve --org <组织ID> --json` 查看资源的 `source`，申请时填写该值。用 `astronhub env list --json` 可查看当前账户可用的组织。

授权只满足组织审批条件。环境中的禁止规则仍然生效，实际安装还须通过原有的命名空间、资源可见性、版本和下载权限校验。未配置组织环境的项目和既有本地文件不会被此接口改动。

## 从申请到撤销

先配置市场地址并登录。以下示例按角色分别执行，时间使用带时区的 ISO 8601 格式。将示例 ID 和时间替换为实际值。写操作需要填写 1 至 500 个字符的原因，不能包含控制字符。用 `--dry-run` 可以在本地预览请求，确认后用 `--yes` 提交。请勿在原因中填写令牌等敏感信息。

申请人先查看环境，再提交访问申请。读取返回的 `id` 作为下文的 `REQUEST_ID`。

```sh
astronhub env resolve --org ORG_ID --json
astronhub access request skill:@ops/build --org ORG_ID --operation install --expires-at 2030-03-31T18:00:00+08:00 --reason "构建发布包" --dry-run --json
astronhub access request skill:@ops/build --org ORG_ID --expires-at 2030-03-31T18:00:00+08:00 --reason "构建发布包" --yes --json
astronhub access list --org ORG_ID --scope mine --json
```

另一名拥有组织负责人角色 `ORG_OWNER` 的成员检查待办并批准申请。如需驳回，将 `approve` 换成 `reject` 并说明原因。本人不能审批自己的申请。并发审批只有一项决定生效，另一项收到 HTTP 409 后应重新读取状态。

```sh
astronhub access list --org ORG_ID --scope pending --page 0 --limit 20 --json
astronhub access status REQUEST_ID --org ORG_ID --json
astronhub access approve REQUEST_ID --org ORG_ID --reason "通过发布审核" --yes --json
```

申请人可检查授权，并在原有效期内委托给同组织另一名有效成员。受托人不能是本人或原审批人，也不能继续委托。记录返回的独立委托 ID，以便只撤销这一次委托。

```sh
astronhub access check skill:@ops/build --org ORG_ID --json
astronhub access delegate REQUEST_ID --org ORG_ID --user USER_ID --expires-at 2030-03-30T10:00:00Z --reason "临时代班" --yes --json
astronhub access revoke DELEGATION_ID --org ORG_ID --reason "代班结束" --yes --json
astronhub access revoke REQUEST_ID --org ORG_ID --reason "发布完成" --yes --json
astronhub access check skill:@ops/build --org ORG_ID --json
```

`check` 的退出码表示查询是否成功。集成方应读取 `allowed` 布尔值判断是否有生效的组织授权。撤销原授权会同时撤销其下委托。下一次在线解析组织环境时会重新核验，不会卸载已安装的本地软件。

## 范围和状态

- 当前操作为 `install`，CLI 默认使用此值。资源采用不含版本的完整坐标，例如 `skill:@global/format`、`plugin:@team/lint`、`mcp:@ops/search`、`software:node`。运行时和工具按实际软件来源申请。授权不接受通配符，版本要求由环境方案独立约束。
- 同一成员、资源和操作只允许一条有效或待审批记录。状态为 `PENDING`、`APPROVED`、`REJECTED`、`REVOKED`、`EXPIRED` 或 `INVALIDATED`。到期时自动失效。组织或成员权限版本改变、离职再加入会使原授权失效。重新批准原申请人也不会恢复历史委托。
- `mine` 包含个人申请、收到的委托和发出的委托。组织负责人可以用 `pending` 看待办，或用 `all` 查阅本组织历史。申请人可撤回待审申请，授权持有人、原委托人和组织负责人可撤销相关授权。
- 每次变更与审计记录同事务提交。按组织 ID、请求跟踪 ID 或目标记录 ID 关联 `ENVIRONMENT_ACCESS_REQUESTED`、`APPROVED`、`REJECTED`、`DELEGATED` 和 `REVOKED` 事件，后四项也使用 `ENVIRONMENT_ACCESS_` 前缀。自由文本原因保存在申请中，审计明细保留资源、操作、目标账户、期限和父记录关联。

## 接口与客户端集成

路径前缀为 `/api/v1/cli/organizations/{orgId}/access`。身份取自已认证的当前账户。API 令牌需要下列范围，服务端同时核验组织角色和有效成员关系。会话认证沿用现有 CSRF 要求。

| 方法和路径 | 参数或 JSON 字段 | 令牌范围 |
| --- | --- | --- |
| `GET /check` | `coordinate`、`operation` | `environment:read` |
| `GET /requests` | `scope`、`page`、`size`，默认个人列表，第 0 页，每页 20 条，最多 100 条 | `environment:read` |
| `GET /requests/{id}` | 路径中的申请或委托 ID | `environment:read` |
| `POST /requests` | `coordinate`、`operation`、`expiresAt`、`reason` | `environment:use` |
| `POST /requests/{id}/approve` 或 `reject` | `reason` | `environment:manage` |
| `POST /requests/{id}/delegate` | `userId`、`expiresAt`、`reason` | `environment:use` |
| `POST /requests/{id}/revoke` | `reason` | `environment:use` |

CLI 的 `--json` 输出可用于客户端集成。MCP 默认开放 `access_status` 查询。需要提交申请时，以 `astronhub mcp serve --allow-request` 启动，调用 `request_access` 时传入 `org`、`coordinate`、`expiresAt`、`reason` 和 `confirm: true`。审批、撤销和委托由持有相应权限的用户通过 CLI 或接口完成。
