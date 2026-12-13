# AstronHub 离线引入与审核分发

适用于由 `astronhub.yaml` 声明的普通项目。联网端按项目依赖顺序取得发布物并签名，审核端核对来源和内容，目标机只接受两份签名都有效的包。审核、安装、验证都可断开原站点连接。组织托管项目及带组织环境快照的锁需要在线复核成员和权限，离线导出与导入会拒绝它们。

## 1. 配置站点和可信公钥

三端都要指定**原始站点**，用于对照锁定来源和隔离本地安装记录。可设置 `ASTRONHUB_SKILL_REGISTRY`，也可逐条传 `--registry` 或预先设置本机配置。

```sh
astronhub config set skillRegistry https://hub.example.org
```

导出人与审核人分别在各自受保护的目录中运行一次密钥生成命令。输出目录必须是新目录。

```sh
# 导出端
astronhub offline keygen /keys/source --json

# 审核端
astronhub offline keygen /keys/reviewer --json
```

每个目录包含 Ed25519 的 `private.pem` 和 `public.pem`。私钥文件没有口令加密，需通过文件权限或密钥管理系统限制访问。保留各自的私钥，独立分发并核对公钥和输出的 `keyId`，它是公钥 SPKI DER 的 SHA-256。下例把核对后的两份公钥分别放在 `/trust/source.pem` 和 `/trust/reviewer.pem`。不要将密钥文件放入离线包。工具要求两把不同的密钥，人员分权由组织落实。

## 2. 在联网端导出

在项目目录准备清单并登录，也可将已有的站点令牌注入 `ASTRONHUB_TOKEN`。例如，交付数据包及依赖它的 Skill。

```yaml
version: 1
resources:
  - id: guide
    ref: skill:@team/guide@1.2.0
    needs: [dataset]
  - id: dataset
    ref: software:data@1.0.0
```

```sh
astronhub login
astronhub offline export /transfer/release-1 --dry-run --json
astronhub offline export /transfer/release-1 --signing-key /keys/source/private.pem --json
```

- 预览会认证、读取元数据并检查版本和依赖，不下载二进制文件。已有 `astronhub.lock` 时，必须与项目、站点、平台及已发布版本一致。没有锁时，导出操作解析精确版本并把锁写入离线包，保留项目原状。
- 正式导出重新下载原始发布物，验证软件包、插件摘要和 Skill 解包指纹。目录中同一 SHA-256 只保存一份文件。任一项失败都不会发布部分目录。`source.json` 包含规范化清单、锁、来源站点、登录账号、导出时间、来源公钥指纹、安装所需元数据和来源签名。账号来自导出时的 `whoami`，由导出方签名声明，服务器未另行签名。
- 下载会话、API 令牌、密钥、用户邮箱、YAML 注释和宿主环境变量值不会作为元数据保存。清单中的非机密设置、发布的 MCP 模板以及发布物本身会随包交付。审核前仍需检查这些内容。MCP 凭据只需在消费端按环境变量名提供。
- 输出 `digest` 是完整 `source.json` 文件的 SHA-256。保留此值用于后续审批和安装。目录应按原样复制，避免转码、修改换行符或夹带其他文件。

## 3. 检查依赖并补齐

```sh
astronhub offline inspect /transfer/release-1 --trusted-source /trust/source.pem --json
```

`items` 按安装顺序列出直接依赖 `needs`、所有前置依赖 `dependencies` 和受缺件影响的 `blockedBy`。`missing` 给出缺失或损坏的资源 ID，`assets` 将 ID 映射到对应的文件名和字节数。校验失败返回非零退出码。拒绝不受信任的来源、目录中的额外文件及不匹配的站点或平台。

缺件时可把目录带回有权限的联网端。下例的 `$DIGEST` 由操作员设置为先前核对过的摘要。

```sh
astronhub offline refill /transfer/release-1 --trusted-source /trust/source.pem --expected-digest "$DIGEST" --yes --json
```

`refill` 只下载缺失或损坏的文件，验证原始版本、摘要和长度后恢复，保持来源和审核签名不变。`refilledBy` 为当前补齐账号。若原包已不可用、同版本重新打包后摘要改变或需要更换依赖，应重新导出并审核。只有 `export` 和 `refill` 需要访问原站点。

## 4. 独立审核和分发

审核人先执行 `inspect`，核对输出与 `source.json` 中的来源、版本、依赖、宿主、可执行文件、插件扫描结果、MCP 命令或端点，并按组织要求审核各文件和分发许可。确认后签署审批。拒绝时不签名，不分发。

```sh
astronhub offline review /transfer/release-1 --trusted-source /trust/source.pem --signing-key /keys/reviewer/private.pem --expected-digest "$DIGEST" --yes --json
astronhub offline inspect /transfer/release-1 --trusted-source /trust/source.pem --trusted-reviewer /trust/reviewer.pem --json
```

`review.json` 将批准决定、时间、双方公钥指纹和来源文件摘要绑定在一起。已有审核文件不能覆盖。`inspect` 仅校验来源时，`review` 为 `pending` 或 `unverified`。检查两份签名后才返回 `approved`。可用 `--dry-run` 预览审核。`refill`、`review` 和 `install` 均支持可选的 `--expected-digest`，自动化任务应传入已核对的值来限制本次操作。

## 5. 离线安装和验证

将审核后的整个目录交付给目标机，在目标项目目录执行。安装前确保本机已安装相应宿主、具备安装权限，并已提供 MCP 所需环境变量。

```sh
astronhub offline install /transfer/release-1 --trusted-source /trust/source.pem --trusted-reviewer /trust/reviewer.pem --expected-digest "$DIGEST" --dry-run --json
astronhub offline install /transfer/release-1 --trusted-source /trust/source.pem --trusted-reviewer /trust/reviewer.pem --expected-digest "$DIGEST" --yes --json
astronhub offline verify /transfer/release-1 --trusted-source /trust/source.pem --trusted-reviewer /trust/reviewer.pem --json
```

安装先检查两份签名、全部文件及本机冲突。预览用 `project.required` 列出需要安装的项目项，不写入项目。正式安装会补写缺失的清单和锁，已有文件必须与批准内容相符。执行沿用项目安装器、宿主注册、安装记录与本地修改保护。部分安装失败后，解决报错再运行同一安装命令，已完成的资源可复用。`verify` 会复核离线包和本机项目，`project.ready` 表示受管资源及工具选择与锁一致。只检查待分发的包时使用带两份可信公钥的 `inspect`。

本流程覆盖显式声明的 Skill、插件、MCP 配置、软件、运行时和工具。语言包管理器的传递依赖、系统组件、插件宿主以及 MCP 远端服务需要单独准备。AstronHub 不会回退到在线市场下载，第三方安装器和宿主仍受其自身行为及网络隔离策略约束。离线签名无法实时感知撤销和权限变化，应由分发方维护受信公钥和获准摘要，及时撤回过期或有风险的介质。

## 验证入口

在 `cli` 目录运行 `bun test test/integration/astronhub-offline.test.ts`。测试使用隔离用户目录和本地鉴权站点，覆盖断网安装、依赖缺失和补齐、原锁复用、来源或审批被篡改、角色分离、组织项目拒绝，以及本地修改保护。
