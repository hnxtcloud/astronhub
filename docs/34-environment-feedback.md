# 组织环境回执与变更分析

组织成员通过 CLI 执行受管项目时，服务端按当前登录成员记录部署结果。组织负责人和审计员可以检查最近 30 天内的失败、版本分布、依赖影响和许可使用情况。统计来自成员提交的回执，适合排查与规划。实际结算、强制授权和模型额度仍由对应业务系统负责。

## 查询部署情况

下面以已配置登录和站点的 CLI 为例。将 `org-a` 替换成组织 ID。

```sh
astronhub feedback summary org-a --json
astronhub feedback impact org-a --coordinate software:nodejs --json
astronhub feedback impact org-a --coordinate skill:@dev/build --json
```

| 字段 | 如何理解 |
| --- | --- |
| `since` | 按服务器记录时间计算的 30 天统计窗口起点。该窗口不代表存储保留期。 |
| `truncated` | 为 `true` 时，本次返回的是受保护上限约束的部分结果，不能据此作出完整的影响或席位判断。 |
| `attempts`、`failedAttempts` | 已收到的部署执行次数、失败次数。未执行的预览或被拒绝的首次解析不计入。 |
| `failures` | 按资源坐标、目标版本、失败阶段汇总。策略复查为 `POLICY`，安装为 `INSTALL`，安装后核验为 `VERIFY`。 |
| `applied` | 按坐标统计实际执行完安装步骤的次数，包含其后核验失败的情况。 |
| `uses` | 客户端显式提交的 `use` 事件数。安装动作和预览不会自动计为使用。 |
| `deployments`、`versions` | 各成员在每个部署位置最近一次成功快照中的非空部署数和资源版本分布。同一资源部署到两个宿主按两个安装目标计数。 |
| `dependencies` | 成功快照中声明的直接依赖，以及 runtime、tool 对软件来源的依赖。 |
| `allowances` | 登记的许可和席位限额、使用席位、超额席位、按当前单价估算的成本。 |

`impact` 按每个部署的资源 ID 和依赖顺序独立计算，再合并受影响的坐标、版本和部署数量。`direct` 表示直接依赖查询对象的资源，`transitive` 表示只通过中间资源受影响的资源。查询对象自身若已部署，其版本也列入 `impactedVersions`。分析不会串联不同项目中恰好同名的依赖。结果限于收到的成功快照，不推断未上报的机器或语言包管理器内部的依赖。

例如一次成功部署记录了 `software:nodejs → runtime:node → skill:@dev/build`。查询软件的影响范围时，运行时在 `direct` 中，构建技能在 `transitive` 中。后续升级失败时，失败会在 `failures` 中显示，版本分布仍保留最近核验成功的版本。提交一个成功的空项目快照可清空该部署的在用席位。

## 上报范围和集成

受管项目执行 `setup`、`sync` 或 `repair` 后，CLI 会报告核验成功的资源或失败阶段。预览、本地诊断和未指定组织的项目不自动上报。回执提交失败时，结果中的 `feedback.recorded` 为 `false`，安装结果仍以本地执行和核验为准。重新执行已授权的项目可上报新的成功快照。

部署 ID 是随机 UUID，按站点、组织、项目和本机工作目录隔离，保存在 CLI 配置目录的 `deployments` 子目录。更换目录或清除配置会生成新 ID，旧 ID 的活跃记录可能保留在统计窗口内。CLI 只发送回执 ID、部署 ID、动作、资源 ID、规范坐标、版本、依赖、软件来源、安装标记和失败分类。不要在任何标识中填写密钥、用户名、路径或业务输入。

其他客户端可通过 CLI 提交 JSON 文件。每次真实使用生成新的 `reportId`，重试同一事件时保留原 ID 和原内容。相同成员的重复回执返回 `replayed: true`，同 ID 的不同内容会被拒绝。并发重试冲突时，可用原始文件再次提交。

```json
{
  "reportId": "348dc1cb-82d5-4719-88a7-70536a547243",
  "deploymentId": "a9ba5f8c-bad5-4e0e-8861-f61a4cc72432",
  "action": "use",
  "entries": [
    { "id": "build", "coordinate": "skill:@dev/build", "version": "2.0.0", "needs": [], "applied": false }
  ]
}
```

```sh
astronhub feedback report org-a --file use.json --yes --json
```

部署回执使用 `setup`、`sync` 或 `repair`，最多包含 200 条按依赖顺序排列的资源。每条 `needs` 引用前面的资源 ID，最多 100 项。运行时和工具可用 `source` 指明软件来源。失败时在失败资源上设置唯一的 `failure` 分类。成功快照按服务端接收时间排列，请勿将过期部署补报为最新状态。使用回执只允许一条资源，`applied` 为 `false`，不带失败信息。

## 许可、配额与成本

负责人可以为每个坐标登记一项席位限额和成本归属。示例将每个活跃部署的估算单价设置为 12.50 元。

```json
{
  "coordinate": "software:nodejs",
  "license": "internal",
  "seats": 50,
  "costCenter": "engineering",
  "currency": "CNY",
  "unitCostMinor": 1250,
  "revision": 0
}
```

```sh
astronhub feedback budget org-a --file budget.json --yes --json
astronhub feedback summary org-a --json
```

创建时使用 `revision: 0`。修改时使用最近一次返回的版本号，遇到冲突应重读 `allowances[].terms`。同一成员同一部署中，一个坐标最多占用一个席位，包含 runtime 和 tool 所依赖的软件来源。`excess` 大于零时应安排许可复核。估算成本 `estimatedCostMinor` 等于 `occupied × unitCostMinor`，两者的金额都以指定币种的最小单位计。该统计不拦截新安装，也不会扣减 New API 或 WeKnora 的额度。

## 接口与权限

接口前缀为 `/api/v1/cli/organizations/{orgId}/feedback`。组织及当前成员必须有效。提交回执和更改预算均写入组织审计。回执不会变更资源可见性或审批状态。

| 方法与路径 | 令牌范围 | 组织权限 |
| --- | --- | --- |
| `POST /reports` | `environment:use` | 当前成员，仅本人 |
| `GET /summary` | `environment:read` | 负责人或审计员 |
| `GET /impact?coordinate=...` | `environment:read` | 负责人或审计员 |
| `PUT /budgets` | `environment:manage` | 负责人 |

后端回归用例见 `EnvironmentFeedbackServiceTest` 和 `EnvironmentFeedbackAppServiceTest`。CLI 测试可在 `cli` 目录运行 `bun test ./test/integration/astronhub-feedback.test.ts`。

## 容量保护

- CLI 和服务端分别限制回执文件为 2 MiB，许可配置为 4 KiB。服务端在反序列化前检查实际请求字节数，超出时返回 HTTP 413。
- 复用站点的请求频率控制。默认每名已认证用户每分钟可提交 60 条回执、查询 12 次、修改 30 次预算。管理员可按站点配置中的 `skillhub.ratelimit.categories` 覆盖 `feedback-report`、`feedback-query` 和 `feedback-budget` 三个分类。
- 服务端按时间从新到旧读取最近 30 天内的回执，每次查询最多处理 100,000 条回执、100,000 个资源和 500,000 条依赖。达到任一上限时只保留完整回执。汇总最多列出按坐标排序的前 10,000 项预算。超过上限时 `truncated` 为 `true`，计数、估算成本和影响范围都可能偏低。
- `EnvironmentFeedbackIntegrationTest` 覆盖组织权限、重复上报、配置大小、预算版本冲突，以及持久化后的汇总和影响分析。
