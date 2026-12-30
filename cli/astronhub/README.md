# xthub-cli (preview)

搜索企业内网资源，安装和管理软件、Agent Skills、插件、MCP 配置与 Node 依赖。安装 `xthub-cli` 后可运行 `xthub`、`xthub-cli` 或 `astronhub`。
运行要求为 Node.js 22 或更高版本。安装 Node 依赖时需已安装 npm 或 pnpm。

## 管理当前用户的 Node.js 环境

从普通终端运行。xthub-cli 本身需要 Node.js 22+，机器只有旧版 Node 时，需由宿主提供可运行 CLI 的 Node，或用单独的便携版 Node 启动 CLI。诊断按当前终端的 PATH 查找目标版本。以下命令按需要选择执行。

```powershell
xthub node doctor --json
xthub node setup 24 --dry-run --elevate --json
xthub node setup 24 --yes --elevate
xthub node use 24.19.0 --yes --elevate
xthub node repair --dry-run
```

- `doctor` 列出 PATH 中的 Node、npm、实际版本、nvm 状态和冲突。未指定版本时，`setup` 和 `repair` 保留可用的 Node 24 或更高版本，缺失或过低时补齐。显式指定 24 表示限定主版本。修复只执行可确认的安装与切换，不删除旧目录、不自动改系统 PATH。遇到占用链接、旧版 nvm 仅支持终端、路径抢占等情况，先处理冲突再复检。
- Windows 无 nvm 时默认从 `software:node` 选择匹配架构的 MSI。内网条目名不同可增加 `--from software:nodejs`，有重名包时增加 `--package-id <id>`。支持显示版本 24、包完整版本为 24.x.y 的条目。已有软件安装入口也支持 `xthub install software:nodejs --yes --elevate`。使用可信站点，确认产品和版本。校验目录摘要不能替代发布者身份验证。
- 有 nvm 时优先选择已安装的版本。缺少版本时，`node setup` 和 `node use` 从 nvm 镜像下载。内网 nvm-windows 可运行 `xthub nvm mirror https://mirror.example.org/nodejs/ --dry-run` 核对后改用 `--yes`。镜像需支持 nvm 使用的 Node 发行目录。单个 MSI 和 npm 私服都不能作为该镜像。已有 nvm 时不会自动执行系统 MSI。
- `--yes` 确认 CLI 操作，`--elevate` 显式请求 Windows 提权。预览不下载软件或触发 UAC。只有 Windows Installer 或切换已安装版本的 nvm.exe 请求授权。禁止与 `--non-interactive`、`--interactive`、`--download-only` 或 `--portable` 混用。Windows 策略决定是否显示安全桌面、请求管理员凭据或直接拒绝。取消返回 `UAC_CANCELLED`，不会自动重试。nvm 已下载的版本可能保留。安装后重开终端运行 `xthub node doctor`。返回 `rebootRequired` 时按需重启。
- 无管理员权限时可显式使用 `xthub node setup 24 --portable --from software:node-portable --yes`。此方式需要以完整版本发布的 ZIP 或 TAR 包，沿用 runtime 独立安装目录，不修改系统默认版本。

### 管理 npm 用户默认源

```powershell
xthub npm registry get --json
xthub npm registry sync --dry-run --json
xthub npm registry sync --yes
xthub npm registry set https://npm.example.internal/repository/npm-public/ --yes
xthub npm doctor --json
xthub npm registry restore --yes
```

`sync` 从当前 xthub 站点读取管理员发布的 npm 中转地址，`--registry` 可指定站点。也可直接 `set` 可信地址。仅写当前用户的默认 registry，保留其他配置、认证、作用域和项目设置。连续修改后 `restore` 恢复首次接管前的值，若期间手动改过则拒绝覆盖。请勿在提权终端下替其他用户修改配置。与 `xthub config set npmRegistry` 各自独立。

`get` 区分用户值和当前目录生效值，环境变量、项目和作用域配置仍可能覆盖默认值。`doctor` 对生效源匿名请求 `-/ping`，401/403 表示需要认证，未测试带凭据下载。写入操作可加 `--dry-run --json`，预览返回 `planSha256` 时可在相同参数下改用 `--yes --expect-plan-sha256 <摘要>`，发生 `STALE_PLAN` 后须重新预览。

## 应用市场对接

运行 `xthub dependency --help` 查看项目依赖命令。执行前将当前目录切到已授权的项目根。以下示例使用已配置的 npm 源。

```sh
xthub dependency search demo --source npmRegistry --page 0 --limit 20 --json --quiet --non-interactive
xthub dependency versions @sample/demo --json --quiet --non-interactive
xthub dependency plan @sample/demo --pm npm --workspace . --operation add --version 1.2.0 --save dev --scripts deny --json --quiet --non-interactive
xthub dependency apply --plan-id <planId> --expect <digest> --yes --json --quiet --non-interactive
```

前三条命令的 `--registry` 指定 xthub 站点，包源按环境变量、本机配置、站点下发的顺序解析。预览在临时副本生成锁文件。核对来源、包、目标、文件和脚本策略后，再用 300 秒内的一次性计划确认。启用脚本可执行任意代码。出现 `PARTIAL_WRITE` 后先检查实际文件和安装目录，避免直接重试。

单实例资源在 `--dry-run` 返回 `planSha256` 时，可在原参数上改用 `--expect-plan-sha256` 执行。Hosts 使用单独的文件和配置摘要。参数与回归方法详见内网包的 `docs/xthub-cli-app-market.md`。

## 从 xthub 首页安装

点击首页的「下载 xthub-cli」获取安装包（`.tgz`），或打开「安装说明」复制安装命令。安装后执行 `xthub --version` 确认命令可用。默认连接 `http://xthub.xt.com`，从其他站点安装时可按页面提示切换地址。

## 一条命令安装 CLI 工具

xthub-cli 0.3.0 起可从软件中心安装独立命令行工具。管理员在「软件管理 → 版本」填写 CLI 命令名后，用户可以从软件详情页复制选定安装包的命令，或让 CLI 按当前系统和架构自动选择。

```sh
xthub install tool:rtk
```

首次安装会在需要时将用户配置目录下的 `bin` 加入用户 PATH。重新打开终端后执行 `rtk --version`。安装不会运行下载的程序，也不会替你修改 AI 客户端的 Hook。按需运行 `rtk init --global` 配置 Claude Code。

```sh
xthub install tool:rtk@1.3.0 --dry-run
xthub update tool:rtk --check
xthub update tool:rtk
xthub repair tool:rtk
xthub uninstall tool:rtk
```

`tool:` 后面填写软件标识。可附加 `--registry https://hub.example/internal/` 指定站点，私有软件需先登录该站点。多个候选包可通过 `--package-id` 指定。CLI 按软件记录管理工具，`xthub list` 中显示为 `software:rtk`。卸载移除该命令及其软件目录，保留共享的 PATH 目录。原有 `xthub tool install` 仍用于项目工具链，`xthub install rtk` 仍按 Node 依赖处理。

支持 ZIP、TAR.GZ 和 TAR.XZ 中的独立可执行文件。文件名应与 CLI 命令名一致，Windows 添加 `.exe`，Unix 需保留执行权限。可放在根目录、`bin/` 或唯一一层外部目录下的相同位置。CLI 校验包大小和 SHA-256，只将指定文件硬链接至用户命令目录，因此文件系统需支持硬链接，工具应能脱离同目录动态库独立执行。已有同名命令时不会覆盖。

## CLI 自更新

从 0.4.1 起，使用 npm 全局安装的 xthub-cli 可以直接更新。

```sh
xthub self-update
```

使用 `xthub self-update --check` 只检查版本，`--dry-run` 效果相同。添加 `--json` 可读取当前版本、最新版本和是否已更新。追加 `--registry https://hub.example/internal/` 可为本次更新指定 xthub 站点，包含部署前缀。更新完成后执行 `xthub --version` 查看版本。已是最新版或当前版本更高时不会重新安装。

0.3.0 及更早版本需先从首页下载新版，在下载目录执行一次 `npm install -g ./xthub-cli-0.7.0.tgz --offline --ignore-scripts`。自更新要求 Node.js 22+ 和 npm，当前命令须来自同一 npm 的全局安装目录。通过 npx 或 pnpm dlx 运行时，直接指定新版包即可。

更新从站点读取 `registry/cli/xthub-cli/latest.json`，核对包大小和 SHA-256。使用 CLI 专用 npm 仓库时，读取 `xthub-cli/latest`，校验同一仓库内的 `dist.tarball` 和 `dist.integrity`（SHA-512 或 SHA-256）。请使用可信的发布源，优先选择 HTTPS。摘要来自同一发布源，无法替代发布者签名。CLI 会核对包名、版本、命令入口，再让 npm 离线安装已校验的包并禁用安装脚本。缺少摘要或校验不通过时停止，保留当前版本。

### 版本检查

通常运行 `xthub`（含 `--help` 和 `--version`）时会查询发布来源提供的 CLI 版本。离线操作、已安装运行时和工具的本地操作、`hosts`、`mcp serve` 和 `--quiet` 跳过查询。发现新版时，CLI 在 stderr 提示当前版本、新版本和更新地址，由用户决定是否安装。查询超时、站点离线或旧站点没有版本信息时，命令照常运行。使用 `--json` 时，stdout 保留命令结果，失败时 stderr 保留原来的 JSON 错误格式。

通过内网 npm 私服安装时，可长期保存 CLI 发布仓库的地址，也可通过 `ASTRONHUB_CLI_NPM_REGISTRY` 临时指定：

```powershell
xthub config set cliNpmRegistry https://npm.example.internal/repository/npm-public/
```

版本检查依次使用 `ASTRONHUB_CLI_NPM_REGISTRY`、本地 `cliNpmRegistry`、显式指定或构建时预置的 xthub 站点、npm 调用环境的 `npm_config_registry`，最后使用默认站点 `http://xthub.xt.com`。如果 npm 私服读取 `latest` 元数据需要认证，显式设置 CLI 发布仓库并通过 `ASTRONHUB_CLI_NPM_TOKEN` 提供该仓库的只读 token。

## 管理内网 hosts

`xthub hosts` 默认使用 xthub 站点发布的内网映射清单，包含 `auth.xt.com`、`xthub.xt.com` 和 `ai.xt.com`。`apply` 在未指定本地 profile 时会检查站点上的最新清单，站点不可用或不支持该接口时回退到 CLI 内置清单。可以用 `--registry <url>` 指定站点。

```sh
xthub hosts list
xthub hosts apply --dry-run
xthub hosts apply --yes
xthub hosts remove --dry-run
xthub hosts remove --yes
```

默认读取 Windows 的 `%SystemRoot%\System32\drivers\etc\hosts`，或 macOS、Linux 的 `/etc/hosts`。写入系统文件时，在 Windows 使用管理员终端，在 macOS、Linux 使用 `sudo`。可以用 `--hosts-file <path>` 对一个已有的副本试用。

`apply` 同步 `# BEGIN xthub hosts` 到 `# END xthub hosts` 之间的条目，`remove` 移除整个区段。区段外已有的相同映射会直接复用。同一域名在区段外映射到了其他地址时，CLI 会报告冲突并停止写入。可传入自己的 hosts 格式清单，例如 `xthub hosts apply ./team-hosts.txt --dry-run --json`。该清单将作为这次同步的完整映射来源，不请求站点 profile。

## 本地构建与试用

从仓库根目录执行（构建需要 Bun，产物运行只需要 Node）：

```powershell
cd cli
bun install
bun run build:xthub
node ./dist/xthub-cli/bin/xthub.mjs --help
npm pack ./dist/xthub-cli --pack-destination ./dist
```

在另一个项目中安装打包产物：

```powershell
npm install -g C:/Project/astronhub/cli/dist/xthub-cli-0.7.0.tgz
xthub --version
```

发布到公司私服后，才可使用 `npx xthub-cli ...` 或 `pnpm dlx xthub-cli ...`。
首次获取 CLI 时，npm/pnpm 本身也需要配置公司 registry。

制作可拷贝到内网的发布工具包：在 `cli` 目录执行 `bun run prepare:xthub-intranet`。
产物为 `dist/xthub-cli-intranet-0.7.0.zip`，包含安装包、校验文件、跨平台发布脚本和内网操作说明。
内网无需源码或 Bun，使用 Node/npm 即可上传；发布应指定可写的 hosted 仓库地址。

## 查看和修改配置

默认通过 `http://xthub.xt.com` 获取管理员配置的依赖源，也用于 Skill 操作和 CLI 版本检查。运行 `xthub config show` 查看 `defaultSkillRegistry`（安装包默认站点）、`skillRegistry`（当前生效站点）和 `config`（本地已保存的配置）。运行 `xthub config fetch` 查看当前站点发布的依赖源地址。

```powershell
xthub config show
xthub config fetch --json
xthub config set skillRegistry https://hub.example.internal/astronhub/
xthub config set npmRegistry https://npm.example.internal/repository/npm-public/
xthub config set packageManager pnpm
```

`config set` 每次修改一个本地配置项。支持 `skillRegistry`（xthub 站点）、`cliNpmRegistry`（CLI 发布私服）、`packageManager`（`npm` 或 `pnpm`）、`newApiUrl`、`weknoraUrl` 和各依赖源配置。改名后继续读取 `~/.astronhub/config.json` 和原有 `ASTRONHUB_*` 环境变量，可用 `ASTRONHUB_HOME` 指定配置目录。

也可以运行 `xthub config fetch --registry <xthub URL>` 验证站点并在成功后保存。站点地址包含部署前缀（如 `/astronhub/`）。站点按命令行站点参数、`ASTRONHUB_SKILL_REGISTRY`、本地 `skillRegistry`、安装包默认站点的顺序选择。制作内网安装包时，可覆盖安装包默认站点。

```powershell
$env:ASTRONHUB_DEFAULT_SKILL_REGISTRY = 'https://hub.example.internal/astronhub/'
bun run prepare:xthub-intranet
```

超级管理员可在「系统配置 → CLI 依赖源」设置 npm 私服、Maven、PyPI 和 Go 源地址。`xthub config fetch --json` 返回这四类源的 xthub 中转地址，未配置的地址显示为空字符串。xthub 服务端访问真实源，npm 元数据中的压缩包地址也会经过 xthub 中转，因此用户无需直连内网源。npm 和 pnpm 共用站点提供的 npm 地址。

安装 Node 依赖时，优先使用 `--registry`、`ASTRONHUB_NPM_REGISTRY` 或本地 `npmRegistry`，其次使用管理员设置的默认 xthub 中转源。已有本地覆盖的用户可从配置文件中移除 `npmRegistry` 来启用服务端中转。
站点不可用或尚未配置默认源时，CLI 会提示修复配置。旧版服务端仍可通过本地覆盖继续使用。
需要认证时，npm 私服用 `ASTRONHUB_NPM_TOKEN`，xthub 目录操作用 `ASTRONHUB_TOKEN` 或登录凭据。
npm 私服的 token 应具备读取元数据和压缩包的权限。原生 npm/pnpm 获取私服压缩包时，仍需有效的 `.npmrc` 认证配置。

## 统一目录与安装

```powershell
astronhub search "代码审查" --type plugin --limit 10 --page 0 --json
astronhub info plugin:@global/java-dev
astronhub info mcp:@global/gitlab
astronhub install skill:@global/code-review@1.0.0 --agent codex
xthub search node
xthub search node --type software
xthub search software:node
xthub search --type software
astronhub info software:tool
astronhub install software:tool --dry-run
astronhub install software:tool@1.2.3
astronhub list --json
astronhub update software:tool --check
astronhub update software:tool
astronhub uninstall software:tool
```

统一目录支持 skill、plugin、mcp、software。前三类省略命名空间时默认使用 `@global`。裸包名和 `npm:` 前缀使用 npm 依赖源。带市场类型的命令中 `--registry` 指向 xthub 站点。

`xthub search node` 在所有类型中搜索。用 `--type software` 只看软件，也可以直接搜索 `software:node`。软件按名称、标识和描述匹配关键词。

访客只能搜到已发布且开启访客访问的软件。若网页已登录而 CLI 搜不到软件，先用 `xthub config show` 核对站点，再用 `xthub login` 登录该站点。登录凭据按站点保存。使用令牌时需要 `software:read` 权限，旧令牌不会自动获得权限。使用本地保存的旧令牌时，可先运行 `xthub logout`，再重新登录。若设置了 `ASTRONHUB_TOKEN`，请检查该环境变量指定的令牌。

CLI 根据当前操作系统和架构匹配已发布包，优先使用发行版本中的推荐包。多个非语义版本需要指定 `@版本`，包有歧义或指定了 Linux 发行版时需核对后使用 `--package-id 数字`。

ZIP、TAR.GZ 和 TAR.XZ 便携包会校验文件大小和 SHA-256，解压至用户目录下按站点隔离的目录，命令返回实际路径。不会自动修改 PATH。归档不能包含链接、特殊文件、重名路径或超过 20 万个条目，总解压大小限制为 16 GiB。更新先校验新包，再替换现有目录。检测到便携包本地修改时会拒绝覆盖或卸载，备份后可使用 `--force`。

### 原生软件包

先用 `--dry-run` 核对版本、格式、包 ID 和摘要。以 Windows 上的 Node.js 和 JDK 为例，请把软件标识换成站点中的实际标识。

```powershell
xthub install software:nodejs --dry-run
xthub install software:nodejs --interactive
xthub install software:nodejs --yes
xthub install software:jdk --download-only
```

后三条命令按需选一。

- `--interactive` 在 Windows 桌面打开 MSI、NSIS 或 Inno Setup 安装向导，等待向导结束并核对安装结果。可选的路径、组件等由安装包决定。取消会返回非零退出码，确认系统状态未变后可以直接重试。若状态无法确认，请按提示运行 `xthub repair`。不能与 `--non-interactive` 同用。
- `--yes` 用于静默安装。系统软件的更新和卸载仍需 `--yes`。CLI 使用当前系统身份运行，不主动提权或重启。安装成功后保留安装文件用于恢复，并核对系统登记的产品标识和版本。
- `--download-only` 只下载适合当前平台的软件包。通过大小和 SHA-256 校验后，保存到当前目录，返回绝对路径，不解压、不执行、不写安装记录。同名文件不会被覆盖。未知类型的 EXE 也可仅下载，无需指定安装器。手动安装的产品不会自动纳入 xthub 管理。

三种模式互斥，均可加 `--dry-run` 预览，预览不会下载或启动安装程序。

| 格式 | 处理方式 |
| --- | --- |
| MSI | 提取 ProductCode、ProductVersion 和可选 UpgradeCode，使用 Windows Installer 交互或静默安装，返回是否需重启 |
| EXE | 管理员须在确认元数据时声明 portable、nsis 或 inno。后两者还需要 Windows 卸载项键名。未声明仅可下载。`--installer`、`--product-key` 仅用于核对声明。要求唯一、无参数的本地卸载器，登记的 DisplayVersion 应和包原始版本一致 |
| DEB、RPM | 用系统已有的 dpkg 或 rpm 管理单个已验证的包。依赖应预先就绪 |
| DMG | 只读挂载并复制唯一的顶层 .app 到受管目录，校验签名及系统信任结果 |

```powershell
astronhub install software:editor --installer inno --product-key editor_is1 --dry-run
astronhub install software:editor --installer inno --product-key editor_is1 --yes
astronhub update software:editor --yes
astronhub uninstall software:editor --dry-run
astronhub uninstall software:editor --yes
astronhub repair software:editor
```

发现已有的非受管系统软件或系统身份变化时停止操作。原生安装中断后，`list` 会报告 `pending-recovery`。执行 `repair` 根据系统实际状态确认新版本或恢复原记录。旧版也丢失时，需加 `--yes` 才会重新核对目录中的已发布原包和本地摘要并重装旧版。系统出现残缺安装或多个冲突版本时需先通过系统包管理器消除冲突。

开发验证时，在 `cli` 下运行 `bun run build:xthub`，将 `dist/xthub-cli/bin/xthub.mjs` 和 `scripts/smoke-native.mjs` 分别只读挂载到一次性容器的 `/cli.mjs`、`/smoke.mjs`。禁用网络、设置 `ASTRONHUB_SMOKE=1` 后，在带有 Node 和 dpkg 或 rpm、rpmbuild 的镜像中运行 `node /smoke.mjs deb` 或 `node /smoke.mjs rpm`。该脚本会安装并卸载一个临时系统包。

### 插件

```powershell
astronhub install plugin:@global/demo -a codex --dry-run
astronhub plugin add @global/demo -a codex --yes
astronhub plugin update @global/demo -a codex --check
astronhub plugin update @global/demo -a codex --yes
astronhub plugin remove @global/demo -a codex --yes
```

宿主可选 `codex`、`claude-code` 和 `pi`，对应命令需在 PATH 上。CLI 核对发行版、分发包摘要和原生清单后，为 Codex 和 Claude Code 注册本地插件市场，为 Pi 注册本地包。完成后从宿主读回注册状态。不要直接修改受管市场或插件目录。插件需额外依赖时，需先确保宿主可以在内网解析依赖。

### MCP

```powershell
astronhub info mcp:@team/demo
astronhub install mcp:@team/demo -a codex --profile http --set TENANT=demo --bearer-env DEMO_TOKEN --dry-run
astronhub mcp add @team/demo -a codex --profile http --set TENANT=demo --bearer-env DEMO_TOKEN --yes
astronhub mcp update @team/demo -a codex --check
astronhub mcp update @team/demo -a codex --yes
astronhub mcp remove @team/demo -a codex --yes
```

有多个可用连接时需选定 `--profile`。Codex 使用 `CODEX_HOME/config.toml`（默认 `~/.codex/config.toml`），Claude Code 和 generic 使用当前项目的 `.mcp.json`。支持 stdio 和流式 HTTP，后两种宿主还支持旧版 HTTP SSE。预览后核对命令、参数、目标 URL 和配置路径。导入 `server.json` 或填写地址的条目仅写入配置，宿主启动或连接服务后才能验证服务可用性。

`--set` 可重复，仅用于公开变量，值会保存在本机。密钥由宿主环境提供。HTTP 的 `--bearer-env` 接受环境变量名。stdio 的秘密变量通过配置中的环境引用传入，禁止把它们嵌入命令参数。遇到同名的非受管配置或本地改动时停止，保留原配置。

#### 本地 MCP 安装包

0.6.0 起，详情页可为选定宿主生成一次性授权命令。例如在目标项目终端运行以下命令，再在该站点的详情页点击「一键安装」。

```powershell
xthub mcp bridge @team/dbx@1 -a claude-code --registry https://xthub.example.com --yes
```

仅在本机回环地址监听 47836 端口。命令限定站点、宿主和修订，成功后关闭，最多等待 10 分钟。去掉坐标、宿主和 `--yes` 时，终端会在安装前显示文件摘要和目标路径，等待确认。私有资源需要 CLI 登录。浏览器不允许连接 localhost 时可以直接使用下面的安装命令。

以 DBX 为例，`@1` 指 xthub 的修订号，省略时使用当前已发布修订。可将 `codex` 改为 `claude-code` 或 `generic`。非默认站点可附加 `--registry https://xthub.example.com`。

```powershell
xthub install mcp:@team/dbx@1 -a codex --dry-run
xthub install mcp:@team/dbx@1 -a codex --yes
xthub update mcp:@team/dbx -a codex --yes
xthub uninstall mcp:@team/dbx -a codex --yes
```

预览只读取元数据。确认后，CLI 从同一站点下载适配当前平台的文件，逐个核对长度和 SHA-256，安装到 CLI 数据目录下的 `mcp-packages`，再写入宿主配置。

- npm TAR / TGZ 需要 Node.js，所有依赖须随包提供且能平铺为每个包名一个版本。CLI 不执行安装脚本。DBX 在 Windows x64 上需要主包与对应版本的 `@dbx-app/mcp-win32-x64`。
- Python wheel 需要 Python 3 和 pip。CLI 只在上传的 wheel 中解析依赖，拒绝 URL 依赖。
- 0.6.1 起支持打包好的 Node.js ZIP。CLI 使用 node 加载包内 JS、MJS 或 CJS 入口，不安装 npm 依赖。对于小写 `<name>-mcp.mjs` 等入口，CLI 通过 `<NAME>_CONFIG_DIR` 指向独立的个人目录，升级和卸载均保留该目录。
- 内网 OCR 使用 `ocr-mcp-node.zip`。在安装结果的 `localPackage.configDir` 或网页授权终端提示的目录内编辑 `.env`，填写 `OCR_API_KEY`。文件放在 `input` 下，重启 MCP 客户端。真实识别需要内网服务和有效密钥。
- 原生 ZIP 或 Windows EXE 使用包内指定的启动文件。

安装不会启动程序。重新加载宿主后验证服务。DBX 可先在「设置 → MCP」授权只读连接，再调用 `dbx_list_connections`。本地安装目录发生改动时 CLI 会保留文件并停止操作。当前离线清单导出不支持本地 MCP 安装包。

### 清单、更新与恢复

```powershell
astronhub list --json
astronhub doctor --json
astronhub update --check --json
astronhub update --yes --non-interactive --json
astronhub repair skill:@global/demo -a codex --dry-run
astronhub repair skill:@global/demo -a codex --yes
```

`list` 和 `doctor` 按站点读取本机记录。缺失、本地修改、环境变量缺失、宿主状态无法确认或安装待恢复时，`doctor` 输出问题并返回退出码 6。`update --check` 只检查，`update --yes` 处理本站点的受管资源，包括同一 Skill 的各安装目标。其他项目的 MCP 配置会跳过。批量操作逐项返回结果，部分失败时保留成功项并返回非零退出码。

`repair` 可以恢复缺失的 Skill 目录、插件注册和 MCP 配置。先预览，再使用 `--yes`。原始发布版本或摘要无法匹配时停止，MCP 发生修订时需单独预览更新。缺失的密钥需要在宿主环境中补充。系统软件恢复方式见上文。

## 多版本运行时与 CLI 工具

```powershell
astronhub runtime search node
astronhub runtime install node@22.22.3 --from software:node --dry-run
astronhub runtime install node@22.22.3 --yes
astronhub runtime install node@24.19.0 --yes
astronhub runtime use node@24.19.0
astronhub runtime which node
astronhub runtime exec node -- --version
astronhub runtime exec node@22.22.3 --json -- --version
astronhub runtime install java@17.0.15 --from software:jre --yes
astronhub runtime install python@3.13.5 --yes
astronhub runtime use java@17.0.15
astronhub runtime use python@3.13.5
astronhub runtime list
astronhub runtime env --json
astronhub runtime unuse node
astronhub runtime remove node@22.22.3 --yes
astronhub tool search formatter
astronhub tool install fmt@1.0.0 --from software:formatter --bin tools/fmt.exe --yes
astronhub tool use fmt@1.0.0
astronhub tool exec fmt -- --help
```

版本号和包名仅为示例。两组命令复用软件目录，默认源是 `software:<名称>`，可通过 `--from` 指定实际条目。管理员需提供包含普通文件的独立 ZIP、TAR.GZ 或 TAR.XZ 包，Unix 下可执行文件需带执行位。按名称寻找包根目录或 bin 下的程序，也可用 `--bin` 指定包内相对路径。Windows 入口需为 EXE。需要符号链接的原始发行包需先在发布端适配。

安装运行时会执行版本查询，结果须与发行版本一致。工具可以使用任意符合命名规则的名称，安装时只校验文件。各版本独立保存，`use` 设置本站点的本机默认版本，`exec` 也可以显式选择其他版本。选择只作用于 CLI 子进程。调用方可以读取 `env --json` 的 PATH 和 JAVA_HOME 等字段。更新所有资源时跳过固定版本的运行时和工具。升级请先安装新版本、切换并验证，再移除旧版本。

执行参数放在 `--` 之后，CLI 会传递子进程退出码。默认透传终端输入输出。使用 `--json` 时返回 stdout、stderr 和 exitCode，每个输出流保留前 1 Mi 个字符，超限时 `truncated` 为 true。

## 依赖源与原生包管理器

```powershell
astronhub source list --json
astronhub source set pip https://packages.internal/simple/
astronhub source check uv --json
astronhub source clear pip
astronhub deps npm axios --dry-run
astronhub deps pnpm
astronhub deps pip "requests==2.32.5"
astronhub deps uv
astronhub deps maven verify --dry-run
astronhub deps go
```

`source set` 和 `clear` 只修改本机覆盖。读取时依次使用环境变量、本机覆盖和管理端默认值。地址限不含凭据、查询参数或片段的 HTTP(S) URL。检查命令匿名请求源根地址，报告 HTTP 状态且不跟随跳转。某些代理没有根路径索引，可通过项目依赖安装验证实际访问。检查失败或未配置时退出码为 6。

| 包管理器 | 环境变量 | 行为 |
| --- | --- | --- |
| npm、pnpm | `ASTRONHUB_NPM_REGISTRY` | 复用 Node 依赖安装流程 |
| pip、uv | `ASTRONHUB_PYPI_INDEX` | 在项目 `.venv` 内安装，首次使用会调用 Python 创建环境。支持包名、单个版本约束，省略参数时读取仅含此类条目的 requirements.txt |
| Maven | `ASTRONHUB_MAVEN_REPOSITORY` | 调用 PATH 上的 mvn，临时 settings.xml 设置统一镜像。无参数时运行 dependency:go-offline。执行结束清理临时文件 |
| Go | `ASTRONHUB_GO_PROXY` | 仅指定一个模块代理，未提供包名时执行 go mod download，有参数时执行 go get。保留模块校验要求，内网应提供所需的校验服务 |

所有 `deps` 命令支持 `--dry-run`。使用 `--registry` 时指定的是 xthub 站点。包管理器及项目构建脚本仍会使用其余项目设置，配置源本身不提供网络隔离。

## 项目环境

```powershell
astronhub init --project
astronhub plan --json
astronhub setup --dry-run --json
astronhub setup --yes --non-interactive --json
astronhub doctor --project --json
astronhub plan --offline --json
astronhub repair --project --yes --json
astronhub plan --refresh --json
astronhub sync --refresh --yes --json
```

在项目根目录使用 `init --project` 创建空清单。已有清单只做校验。普通 `init` 仍用于安装 Agent 使用声明。按本企业已发布的资源编辑 `astronhub.yaml`，例如下面这份清单。

```yaml
version: 1
cliNode: ">=22"
resources:
  - id: node
    ref: runtime:node
    range: "^22.0.0"
    from: software:node
  - id: review
    ref: skill:@global/code-review@1.0.0
    agent: codex
  - id: formatter
    ref: tool:fmt@1.0.0
    from: software:formatter
    needs: [node]
  - id: tickets
    ref: mcp:@team/tickets
    agent: codex
    profile: http
    set: [TENANT=demo]
    bearerEnv: TICKETS_TOKEN
    needs: [review]
```

- `resources` 支持 Skill、Plugin、MCP、Software、Runtime 和 Tool。每项有唯一 `id`，`needs` 引用前置资源。可在顶层用 `platforms: [win32-x64, linux-x64]` 限定环境。CLI 会检查循环依赖、重复目标、宿主、平台及版本约束。可选 `range` 对软件包、运行时、工具和插件选择兼容版本，对 Skill 校验解析结果。MCP 使用修订号。
- 首次 `setup --yes` 在全部预检通过后、开始安装前写入 `astronhub.lock`。锁文件固定站点、平台、清单摘要、资源顺序、版本、内容摘要和适用的包 ID。中断不会撤销已经成功的安装。再次执行时只补齐缺失或版本不匹配的项。遇到本地修改、同版本内容变化、来源不匹配时会停止。
- `setup` 和 `sync` 默认沿用现有锁。变更清单或主动升级时，先用 `plan --refresh` 核对，再执行 `sync --refresh --yes` 重新解析。清单去掉资源不会卸载本机副本。项目设置只在该目录中优先于个人运行时和工具选择。选择在安装全部验证通过后生效。软件和插件仍按各自的安装范围管理。
- `doctor --project` 和 `plan --offline` 只检查锁文件和本机记录。未解析、缺失或有冲突时返回非零退出码，`missing` 列出相关资源 ID。离线执行不会下载缺包。`repair --project` 按现有锁补齐丢失项，不自动升级。源代码项目的 npm、pip、Maven 等依赖仍由 `deps` 和对应包管理器的项目文件管理。
- 将清单和锁文件一同交给同一平台的其他使用者。不要把密钥写入项目文件。CLI 不执行清单里的任意命令，插件和运行时安装期间仍可能运行发布者的程序，应先审核来源。

## Node 依赖

```powershell
xthub install @types/node@26.6.5 -D --dry-run
xthub install @types/node@26.6.5 -D
xthub install axios
xthub install
xthub install axios --pm pnpm
xthub install axios --pm pnpm --filter my-app
xthub install axios --pm pnpm -w
```

`xthub node add` / `xthub node install` 是别名。
包管理器按 `--pm`、最近的项目/祖先 workspace 中的 `packageManager` 或锁文件、用户配置、npm 默认值选择。
冲突锁文件需显式指定 `--pm`，不自动迁移锁文件。用户默认值可用 `config set packageManager pnpm` 设置。
支持 registry 包名、固定版本、版本范围和标签。使用带空格的版本范围时请加引号。
`--dry-run` 仅解析配置并展示计划。使用管理员默认源时会请求 xthub 配置。用 `--ignore-scripts` 跳过依赖脚本，用 `-E` 保存准确版本。

### scoped 包兼容机制

安装期间临时启动仅监听 `127.0.0.1` 的 registry 网关，将 `/@scope%2fpackage` 元数据路径转换为
`/@scope/package` 再访问配置的私服，因此也能处理间接依赖和版本范围。
管理员默认源由 xthub 服务端中转，元数据中的 `dist.tarball` 会改写为稳定的 xthub 地址。CLI 本地网关仍用于处理 scoped 包路径和显式 `--registry` 源。npm 审计请求在兼容模式下关闭。
网关只提供 GET/HEAD，拒绝上游重定向，并在安装结束后关闭。

试用限制：原有 `.npmrc` 中的 `@scope:registry` 会优先于普通 registry，可能绕过网关，需先检查这类配置。
私服应在元数据中返回客户端可访问的稳定压缩包 URL；该 URL 若仍包含不被私服支持的编码，需进一步适配。
后续重新安装仍建议使用 `xthub install`，它会为解析元数据重新开启网关。
工具遵循 npm/pnpm 原有依赖脚本策略，不自动关闭脚本，也不会自动批准 pnpm 拦截的构建脚本。

## Skills

```powershell
xthub login
xthub skill find review
xthub skill add @global/code-review
xthub skill add @global/code-review@1.0.0 -a claude-code
xthub skill add @global/code-review -a codex -g
xthub skill list
xthub skill update @global/code-review --check
xthub skill update @global/code-review
xthub skill remove @global/code-review
```

使用项目现有 SkillHub CLI 的下载校验、安全解压、安装元数据和登录实现。
默认安装到当前项目 `.agents/skills`；Codex 使用相同共享目录，Claude Code 使用 `.claude/skills`。
其他 Agent 沿用原 CLI 的 profile；`--dir` 可指定目录，与 `--agent` / `-g` 互斥。
登录凭据和 Skill 安装记录与原 CLI 共用 `~/.skillhub`。移除操作只移除本地安装，不删除服务器上的 Skill。
`skill update` 需要显式指定坐标，`--skill-version` 可选择安装版本。移除时先检查全部选中目标，发现修改时停止，备份后可显式加 `--force`。

## New API 与 WeKnora

使用者在本机配置已有服务的地址。保留路径前缀，地址不能含有凭据、查询参数或片段。也可用 `ASTRONHUB_NEW_API_URL` 和 `ASTRONHUB_WEKNORA_URL` 覆盖本机设置。

```powershell
astronhub config set newApiUrl https://models.internal/
astronhub config set weknoraUrl https://knowledge.internal/
astronhub model list --json
astronhub model info team/demo
astronhub model use team/demo
astronhub model current
astronhub model check
astronhub model quota
astronhub model configure -a generic --json
astronhub model configure -a codex --dry-run
astronhub model configure -a codex --yes
astronhub kb list --json
astronhub kb info kb-1
astronhub kb connect kb-1
astronhub kb current
astronhub kb search "项目交付规范" --limit 5 --json
astronhub kb search "项目交付规范" --kb kb-2 --json
```

- New API 使用 `ASTRONHUB_NEW_API_KEY`，WeKnora 使用 `ASTRONHUB_WEKNORA_KEY`。由使用者的环境或企业密钥管理工具提供，不要写进清单、命令参数或日志。两类接口分别使用 Bearer 和 X-API-Key，遇到重定向停止请求。当前选择按服务地址隔离。切换令牌后根据服务返回的实际权限重新查询。
- `model info` 和 `model check` 检查令牌能看到的模型目录。只有 `model check --probe --yes` 会发出一次简短的 Responses API 推理请求，可能消耗额度。`model quota` 显示网关返回的令牌额度原值，用户总额仅在网关允许时返回。参考 [New API 模型路由](https://github.com/QuantumNous/new-api/blob/main/router/relay-router.go) 和 [令牌用量接口](https://docs.newapi.pro/zh/docs/api/management/token-management/usage-token-get)。
- `generic` 返回提供方配置和环境变量名称。`codex` 生成 `$CODEX_HOME/astronhub.config.toml`，默认目录为 `~/.codex`。使用支持独立配置文件的 Codex 运行 `codex --profile astronhub`。CLI 会保护已有或手动修改的文件。连接前需确认所选模型和网关支持 Responses API。参考 [Codex 模型提供方配置](https://developers.openai.com/codex/config-advanced/)。
- `kb connect` 验证指定知识库并记住 ID。`kb search` 每次只查询一个知识库，返回原始命中片段和来源标识。使用 `--kb` 可临时指定其他授权库。仅在调用时查询，CLI 不保存检索正文。参考 [WeKnora 知识库接口](https://github.com/Tencent/WeKnora/blob/main/website-docs/04-api/02-api-knowledge.md) 和 [知识搜索接口](https://github.com/Tencent/WeKnora/blob/main/docs/api/knowledge-search.md)。

## Agent、工作流和企业服务

定义文件采用 JSON。下面是三份独立文件的内容，示例中的模型 ID 和知识库 ID 要替换为已授权的实际 ID。

`assistant.json`

```json
{
  "kind": "agent", "name": "manuals", "version": "1.0.0",
  "description": "查询团队操作手册", "model": "team/demo",
  "kb": "kb-1", "instructions": "依据检索到的手册回答问题，标出来源。"
}
```

`flow.json`

```json
{
  "kind": "workflow", "name": "handover", "version": "1.0.0",
  "description": "提取交付检查项",
  "steps": [
    { "action": "search", "kb": "kb-1", "limit": 5 },
    { "action": "respond", "model": "team/demo", "instructions": "列出交付所需的检查项。" }
  ]
}
```

`entry.json`

```json
{
  "kind": "service", "name": "tickets", "version": "1.0.0",
  "description": "团队工单服务", "type": "api", "owner": "IT",
  "url": "https://tickets.internal/api", "documentation": "https://tickets.internal/docs"
}
```

```powershell
astronhub workflow import flow.json
astronhub workflow run local/handover@1.0.0 --local --dry-run
astronhub workflow run local/handover@1.0.0 --local --input "交付检查" --yes
astronhub agent publish assistant.json --namespace team --dry-run
astronhub agent publish assistant.json --namespace team --yes
astronhub agent add @team/manuals@1.0.0
astronhub agent info @team/manuals@1.0.0 --local
astronhub service publish entry.json --namespace team --dry-run
astronhub service list --json
astronhub service info @team/tickets
```

三类定义复用 Skill 版本与审核机制，对应的 Skill 名称以 `agent-`、`workflow-`、`service-` 开头。只打包生成的 `SKILL.md` 和校验后的 `astronhub.json`。提交默认使用 `namespace-only`，响应中的 `status` 表示服务端实际状态。收到 `PENDING_REVIEW` 时仍需审核。目录查询以名称前缀筛选 Skill 搜索候选，读取和安装时核对声明类型、身份、版本和指纹。

本地 `import` 直接使用当前用户提供的定义，`add` 下载市场版本。执行市场来源的本地定义前会再次向市场核对。工作流最多 12 步，仅支持顺序检索和模型回答。上一步输出会作为下一步输入，可能将知识片段发送至模型网关，执行前请核对数据范围和额度。使用 `--dry-run` 查看步骤，使用 `--yes` 授权一次执行。服务类型可为 `web` 或 `api`，只提供目录信息。

## 其他客户端集成

```powershell
astronhub match "代码审查" -a codex --json
astronhub mcp serve
```

`match` 汇总目录搜索结果，按名称、摘要关键词和宿主匹配排序。客户端可以将 `astronhub` 作为本地命令、`["mcp","serve"]` 作为参数、项目根目录作为工作目录启动 [MCP stdio 服务](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)。使用 [MCP 工具调用](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) 获取结构化结果。默认提供 `match_task`、`resource_info`、`list_installed`、`plan_project`、`verify_project`、`doctor`、`list_models`、`list_knowledge_bases` 和 `search_knowledge`。

只向可信客户端开放 `astronhub mcp serve --allow-apply`。调用方先展示 `plan_project` 的在线计划，请使用者确认后再将本会话的 `planId` 和 `confirm: true` 传给 `apply_project`。服务会重新解析，发现计划变化时拒绝，提交后计划 ID 失效。调用完成后用 `verify_project` 验证。客户端负责展示确认界面，服务本身不弹窗。

## 组织管理的研发环境

新组织由持有 `organization:create` 的平台超级管理员创建。负责人用 `organization:roles` 授予成员管理权限，成员管理员用 `organization:members` 加入已有平台账户。各条命令按相应角色切换凭证，写入前可用 `--dry-run` 代替 `--yes`。使用 `org member` 可查询用于 `org suspend`、`org reactivate` 的成员 ID，使用 `org roles` 可查询用于 `org revoke-role` 的角色绑定 ID。

```powershell
astronhub org create --slug engineering --name "研发中心" --user OWNER_USER_ID --yes --json
astronhub org grant --org ORG_ID --user OWNER_USER_ID --role MEMBER_ADMIN --yes --json
astronhub org add --org ORG_ID --user USER_ID --yes --json
```

在空项目中用当前登录用户选择组织。从 `env list` 取得组织 ID，项目键来自成员映射。只使用企业、部门、岗位和个人方案时，可省略 `--project-key`。

```powershell
astronhub env list --json
astronhub env resolve --org ORG_ID --project-key atlas --json
astronhub init --project --org ORG_ID --project-key atlas
astronhub plan --json
astronhub setup --yes --json
astronhub doctor --project --json
```

环境按企业、部门、岗位、项目、个人顺序合并。强制设置会锁定资源和安装来源，禁止规则优先。受管项目的 `astronhub.yaml` 保留空的 `resources`，增补项由个人方案维护。锁文件绑定当前成员及方案。方案改变后先执行 `plan --refresh`，确认后使用 `sync --refresh --yes`。受管项目仅支持离线检查，`policy.verified=false` 表示本次未联网核对权限。权限撤销会阻止后续受管安装，已安装项目的处置和原市场资源权限单独管理。

用 `env resolve` 查看申请所需的 `source`。将下面的示例时间和标识替换为实际值。

```powershell
astronhub access request software:node --org ORG_ID --expires-at 2030-01-01T00:00:00Z --reason "项目构建" --dry-run
astronhub access request software:node --org ORG_ID --expires-at 2030-01-01T00:00:00Z --reason "项目构建" --yes --json
astronhub access status REQUEST_ID --org ORG_ID --json
```

MCP 默认可用 `resolve_environment` 和 `access_status`。提交申请需单独启用 `mcp serve --allow-request`，在调用 `request_access` 时传入 `org`、`coordinate`、`expiresAt`、`reason` 和 `confirm: true`。申请、执行分别授权，审批和撤销仅通过直接 CLI 或管理接口操作。

组织负责人可用 `env profile`、`env set` 管理各层方案。成员管理员使用 `env assignment` 和 `env assign`。使用带 `environment:manage` 的管理令牌和对应角色。普通用户可在 `env set` 中更新本人的 PERSONAL 方案。写入须提交包含当前 `revision` 的 JSON 文件，首次创建用 0。

受管项目执行时会提交部署别名、资源坐标、版本、依赖及执行结果。检查返回的 `feedback.recorded`。组织负责人及审计员可用 `feedback summary ORG_ID`、`feedback impact ORG_ID --coordinate software:node` 查阅最近 30 天回执。使用 `feedback budget` 配置许可、席位、单价和成本中心，统计用于超限提示和费用估算。

## 普通项目离线分发

在联网端和审核端各用 `offline keygen <新目录>` 生成单独的密钥对。私钥留在各自受保护的目录内，提前将两份公钥交给目标机。各端配置相同的原始市场 URL。下面的 `$digest` 来自审核过的 `inspect` 输出。

```powershell
astronhub offline export ./release --signing-key ./source/private.pem --json
astronhub offline inspect ./release --trusted-source ./trust/source.pem --json
astronhub offline review ./release --trusted-source ./trust/source.pem --signing-key ./reviewer/private.pem --expected-digest $digest --yes
astronhub offline install ./release --trusted-source ./trust/source.pem --trusted-reviewer ./trust/reviewer.pem --expected-digest $digest --dry-run
astronhub offline install ./release --trusted-source ./trust/source.pem --trusted-reviewer ./trust/reviewer.pem --expected-digest $digest --yes
astronhub offline verify ./release --trusted-source ./trust/source.pem --trusted-reviewer ./trust/reviewer.pem
```

若清单中的文件缺失，联网端可用 `offline refill ./release --trusted-source ./trust/source.pem --expected-digest $digest --yes` 补齐。分发只覆盖项目清单声明的资源，语言包管理器的传递依赖仍需独立镜像。不要随包复制签名私钥、凭证或访问令牌。

## Agent 使用声明

```powershell
xthub init --agent codex
xthub init --agent claude-code
```

在当前项目安装随包提供的 `xthub` 使用 Skill，并写入 `AGENTS.md` / `CLAUDE.md`。已有旧版 CLI 生成的入口会随 `init` 更新。
保留现有指令，重复运行不会重复追加；已有同名但内容不同的 Skill 或管理块会明确报错。
初始化或安装后，部分 Agent 需要刷新或开启新会话才会发现 Skill。

Agent 调用示例：

```powershell
xthub install axios --non-interactive --json
xthub skill add @global/code-review -a codex --non-interactive --json
```

`--json` 的 stdout 用于结构化结果，依赖安装日志写入 stderr。单项命令报错时，stderr 返回包含 `ok`、`message`、`exitCode` 和可选 `details` 的 JSON。以退出码确认执行是否成功。`--quiet` 抑制普通成功输出，保留 JSON 结果和错误。`--non-interactive` 不代表同意安装，需确认的操作仍要显式传 `--yes`。
退出码：0 成功；1 操作失败；2 SkillHub 认证失败；3 网络错误；4 文件操作失败；5 用法/配置错误；6 校验失败。
