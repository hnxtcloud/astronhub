# 白泽应用市场与 xthub-cli 0.7.0

## Node 环境接入

使用 [Node 环境管理命令](../cli/astronhub/README.md) 检测外部环境和管理当前用户的 npm 默认源。运行 CLI 的宿主可使用独立 Node.js 22+，目标环境以传入 PATH 为准。白泽进程不需要管理员权限。

1. 读取 `node doctor --json` 和 `npm registry get --json`。以实际项目为工作目录才会展示该项目的覆盖配置。
2. 根据用户选择执行 `node setup`、`node use`、`node repair` 或 `npm registry sync` 的 `--dry-run --json`。有提权意图时在预览和执行中同时指定 `--elevate`，勿传 `--non-interactive`。若返回无需变更则直接复检。
3. 保留同一来源、目标和操作身份。确认后将 `--dry-run` 换成 `--yes --expect-plan-sha256 <planSha256>`。nvm 镜像缺少本地目标时预览不能保证下载成功，按需固定完整版本。授权取消、计划失效和环境验证失败应分别处理，不自动重试。
4. 确认系统 PATH 是否已刷新，分别验证终端版本与白泽实际使用的版本。npm 配置独立确认，保存后复读当前生效值。可用 [提权验收脚本](37-windows-acceptance.md) 做隔离验证。

## 应用市场对接

运行 `xthub dependency --help` 查看项目依赖命令。执行前将当前目录切到已授权的项目根。以下示例使用已配置的 npm 源。

```sh
xthub dependency search demo --source npmRegistry --page 0 --limit 20 --json --quiet --non-interactive
xthub dependency versions @sample/demo --json --quiet --non-interactive
xthub dependency plan @sample/demo --pm npm --workspace . --operation add --version 1.2.0 --save dev --scripts deny --json --quiet --non-interactive
xthub dependency apply --plan-id <planId> --expect <digest> --yes --json --quiet --non-interactive
```

前三条命令的 `--registry` 指定 xthub 站点，包源按环境变量、本机配置、站点下发的顺序解析。预览在临时副本生成锁文件。核对来源、包、目标、文件和脚本策略后，再用 300 秒内的一次性计划确认。启用脚本可执行任意代码。出现 `PARTIAL_WRITE` 后先检查实际文件和安装目录，避免直接重试。

### 隔离联调

从仓库根目录或内网包解压根目录运行 `node cli/scripts/dependency-fixture.mjs 18082`。夹具只监听回环地址，接受 GET 和 HEAD，提供 demo、@sample/demo 和 fixture-helper 的 1.1.0、1.2.0。包中有写入 script-ran 文件的 postinstall 哨兵。停止服务使用 Ctrl+C。

白泽为 CLI 子进程设置 `ASTRONHUB_NPM_REGISTRY=http://127.0.0.1:18082/npm/`，并为查询和预览传入 `--registry http://127.0.0.1:18081/`。没有本地覆盖时，也可用夹具站点 `--registry http://127.0.0.1:18082/` 测试来源发现。CLI 使用 source list 的优先级，源键为 npmRegistry。站点令牌不用于 npm 请求。私有源使用独立的 ASTRONHUB_NPM_TOKEN。仅使用可信源和不带凭据、查询参数、片段的 HTTP(S) URL。

- search 关键词为 1 至 160 个字符，页码从 0 开始，每页 1 至 100 条。versions 接受完整包名，可用 --version 筛选精确版本。查询不启动安装程序。
- plan 要求 --pm npm 或 pnpm、--operation add 或 update、--save prod 或 dev 及精确版本。--workspace 默认为 .，子包传 packages/a 等唯一相对路径。update 对应目标字段已直接声明的包。依赖提升时也核对实际安装版本。
- 预览和执行须使用相同的真实工作目录、配置目录、来源及包管理器。计划保存于用户配置目录的 dependency-plans 下。摘要覆盖源、版本、脚本策略、清单和锁文件修订，排除 ID 和时间。apply 在项目锁内重新解析，计划消费后不可重放。
- 支持普通 npm 项目、npm workspaces 与 packages 列表形式的 pnpm-workspace.yaml。对冲突锁、越界链接、复杂 workspace 配置、自定义非空 .npmrc、包管理器钩子、覆盖规则和非仓库依赖采取保守拒绝。要求包提供可校验的 SRI 和源内归档地址。项目需允许使用当前支持的 npm 或 pnpm 生成相应锁文件。
- 脚本默认 deny。allow 只在明确授权后使用，仍受包管理器自身策略约束。写操作涉及多个文件和 node_modules，无法保证整体回滚。执行被强杀、没有回执或收到 PARTIAL_WRITE 时，核对清单、锁文件、安装目录和其它子包后重新预览。files 中的 after 为期望摘要，不能代替回读。

### 脱敏样例

以下 JSON 省略部分字段，尖括号内为替代值。成功读取 stdout，失败读取 stderr。统一加 --json --quiet --non-interactive。交互向导需去掉 --non-interactive。

```json
{"ok":true,"source":"npmRegistry","registry":"http://127.0.0.1:18082/npm/","page":0,"limit":1,"last":false,"items":[{"name":"@sample/demo","description":"Local xthub app-market fixture","latest":"1.2.0"}]}
{"ok":true,"name":"@sample/demo","versions":[{"version":"1.2.0","integrity":"sha512-<sri>","deprecated":false}],"distTags":{"latest":"1.2.0"}}
{"ok":true,"dryRun":true,"planId":"<uuid>","digest":"sha256:<hex>","expiresIn":300,"root":"<project>","workspace":".","pm":"npm","pmVersion":"11.17.0","operation":"add","save":"dev","field":"devDependencies","scripts":"deny","package":{"name":"@sample/demo","previous":null,"version":"1.2.0","integrity":"sha512-<sri>"},"files":[{"path":"package.json","role":"manifest","before":"sha256:<old>","after":"sha256:<new>"},{"path":"package-lock.json","role":"lock","before":null,"after":"sha256:<lock>"}],"effects":["node_modules"]}
{"ok":true,"dryRun":false,"changed":true,"digest":"sha256:<hex>","workspace":".","name":"@sample/demo","version":"1.2.0","scripts":"deny","files":[{"path":"package.json","after":"sha256:<new>"},{"path":"package-lock.json","after":"sha256:<lock>"}]}
{"ok":false,"exitCode":6,"code":"STALE_PLAN","retryable":true,"changed":false,"files":[]}
```

退出码 0 成功，1 一般失败，2 认证或权限，3 网络，4 文件，5 参数，6 校验。依赖错误按 code 区分 SOURCE_UNSET、AUTH_EXPIRED、FORBIDDEN、OFFLINE、NOT_FOUND、AMBIGUOUS_WORKSPACE、LOCK_CONFLICT、STALE_PLAN、INTEGRITY_MISMATCH、PARTIAL_WRITE、UNSUPPORTED 等。冲突后重新预览，再由用户确认。保留旧命令仅提供 message 和 exitCode 时的兜底处理。

## Hosts 与资源维护

- `xthub hosts apply --dry-run --registry <site> --hosts-file <fixture>` 返回 origin（server、builtin、file）、fallbackReason、writable、fileSha256 和 profileSha256。确认时移除 --dry-run，原样传回 --expect-file-sha256、--expect-profile-sha256 和 --yes。remove 须单独预览。只读、来源变化或文件变化时停止。
- 对单个 software、tool、plugin、mcp、skill 坐标，用 install、update、repair、uninstall 支持的动作预览。tool 和 runtime 子命令使用 install、use、unuse、remove。执行保留原站点、目标、版本、宿主、--package-id 和模式参数，去掉 --dry-run，添加 --expect-plan-sha256 和预览返回的 64 位十六进制 planSha256。该摘要没有 sha256: 前缀。按命令要求另传 --yes 或 --interactive。
- 对照 instanceId、revision、host、scope、path、version 和 sha256 或 fingerprint，执行后回读。多目标、批量操作、共享版本的部分 Skill 更新和强制覆盖不能作为单实例绑定操作。没有摘要时不开放确认按钮。
- `xthub info software:<slug> --json --quiet` 的 detail.releases[].packages[] 提供 installer、productKey、supportedModes。未声明或声明无效的 EXE 仅允许 --download-only。安装器身份与 Electron 更新渠道的 NSIS 确认相互独立。向导取消后不自动退回静默安装。
- `xthub repair software:<slug> --dry-run --json --quiet` 核对原 packageId、version、sha256、installer、repairScope 及 requiresConfirmation。只恢复归属明确且原包完整的受支持安装。归档内容修复返回 UNSUPPORTED。执行后检查 changed 和 rebootRequired。

## 服务端管理员声明

部署含 V104 迁移的服务端。管理员在确认 Windows EXE 草稿时调用 `POST /api/v1/admin/software/packages/{id}/confirm-metadata`。沿用原权限与审计流程。示例请求如下。

```json
{"displayVersion":"1.2.0","originalFullVersion":"1.2.0","targetOs":"WINDOWS","targetArch":"X86_64","applicabilityNote":"Windows x64","installer":"inno","productKey":"Demo_is1"}
```

portable 不带 productKey。nsis 和 inno 必须提供经核实的卸载注册表键名，禁止填写路径或命令。声明随确认后的包修订固定。未声明的旧 EXE 继续仅供下载，需用新修订补充身份。旧站点仍可配合 CLI 查询和管理其他资源。

## 回归入口

在 cli 目录构建后将 ASTRONHUB_TEST_ENTRY 设为 dist/xthub-cli/bin/xthub.mjs 的绝对路径，再运行以下命令。Windows 自测不安装真实产品，真实验收按 [Windows 操作说明](37-windows-acceptance.md) 在一次性虚拟机中执行。

```sh
bun test test/integration/dependency.test.ts test/integration/hosts.test.ts test/integration/software-plan.test.ts
bun test test/integration/astronhub-command.test.ts test/integration/astronhub-environment.test.ts
node scripts/smoke-windows-native.mjs --self-test
```
