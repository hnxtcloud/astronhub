# xthub-cli 内网发布包

应用市场集成、只读 npm 夹具和 JSON 样例见[对接说明](docs/xthub-cli-app-market.md)。

将整个 ZIP 拷贝到内网并解压。内网电脑需要 Node.js 22+ 和 npm；无需源码、Bun 或重新构建。
CLI 自身的 JavaScript 依赖已经打包，发布包没有需要额外下载的 dependencies。
包内包含 npm 安装包、跨平台发布脚本、release.json、验收脚本和 SHA256SUMS。密钥和个人 npm 配置由使用方独立提供。

## 在内网直接试用

在解压目录执行 `node cli/dist/xthub-cli/bin/xthub.mjs --help`。也可以使用 `npm install -g ./xthub-cli-0.7.0.tgz --offline --ignore-scripts` 安装随包提供的 CLI。文件名以 `release.json` 为准。核对通过可信渠道收到的 ZIP 摘要，解压后可使用 `sha256sum -c SHA256SUMS` 校验各文件。

[CLI 使用说明](cli/astronhub/README.md)涵盖常用命令。组织功能需要配套的 xthub 服务端和 V94 至 V96 迁移。参考[组织配置](docs/31-environment-profiles.md)、[审批与委托](docs/32-environment-access.md)、[离线分发](docs/33-offline-distribution.md)和[用量反馈](docs/34-environment-feedback.md)。

验收脚本在 `cli/scripts`。优先查看 [Windows](docs/37-windows-acceptance.md)、[macOS](docs/35-dmg-acceptance.md)、[New API 与 WeKnora](docs/36-enterprise-ai-acceptance.md) 的先决条件。此包已内置脚本需要的 Node 入口，文档里从源码构建 CLI 的步骤可以跳过。Windows 可先执行 `node cli/scripts/smoke-windows-native.mjs --self-test` 做预览测试。发布到内网 npm 仓库的操作如下。

## 1. 确认上传仓库地址

截图中的 `http://22.56.110.101:19080/repository/npm-public/` 是已知的下载入口。
如果它在 Nexus 中是 npm **group** 仓库，发布时应改用 npm **hosted** 仓库地址。
请在 Nexus 的 Repositories 中确认类型和 URL，或者向管理员索取可写的 npm hosted 地址。
下文的 `npm-hosted` 仅为示例名称，并未确认该服务器实际存在此仓库。
若希望继续从 npm-public 下载，请让管理员将上传的 hosted 仓库加入 npm-public 分组。

## 2. 在内网登录

打开解压目录中的终端。先确认 Node 和 npm 可用：

```text
node --version
npm --version
```

将下面地址替换为实际的 hosted 仓库地址，然后执行：

```text
npm login --registry="http://22.56.110.101:19080/repository/npm-hosted/" --auth-type=legacy
```

在 npm 提示中输入内网账号和密码。若企业使用 token，使用企业规定的用户级 `.npmrc` 配置即可。
发布脚本使用 npm 现有认证，不会收集账号或将凭据写入发布包。

## 3. 先预览，再上传（Windows / Linux / macOS 通用）

```text
node publish.mjs --registry="http://22.56.110.101:19080/repository/npm-hosted/" --dry-run
node publish.mjs --registry="http://22.56.110.101:19080/repository/npm-hosted/"
```

脚本先核对安装包的 SHA-256，再调用 npm publish。`--dry-run` 不上传。
上传目标必须显式传入；脚本不会采用 npm 默认 registry，也不支持发布到公共 npm。
脚本跳过发布生命周期脚本并关闭 provenance，无需构建工具或外部签名服务。
发布使用 latest 标签；若仓库已有同名同版本，按私服版本策略处理，通常应增加版本后重新制作发布包。

也可以在核对 SHA256SUMS 后直接使用 npm 上传安装包（文件名以 release.json 为准）：

```text
npm publish ./xthub-cli-0.7.0.tgz --registry="http://22.56.110.101:19080/repository/npm-hosted/" --ignore-scripts --provenance=false
```

本机的预览验证不代表已上传到真实内网仓库；以实际发布成功和下述查询结果为准。

## 4. 验证下载入口并使用

确认 npm-public 分组已包含上述 hosted 仓库后，查询：

```text
npm view xthub-cli@0.7.0 version --registry="http://22.56.110.101:19080/repository/npm-public/"
```

返回 `0.7.0` 后，可以通过以下任一方式使用。

全局安装（无需修改默认 registry）：

```text
npm install -g xthub-cli@0.7.0 --registry="http://22.56.110.101:19080/repository/npm-public/"
xthub config set cliNpmRegistry "http://22.56.110.101:19080/repository/npm-public/"
xthub --version
```

保存 CLI 发布仓库后，运行 `xthub self-update --check` 检查新版，运行 `xthub self-update` 校验并更新 npm 全局安装。0.3.0 及更早版本先按上方命令全局安装一次。仓库需在 `latest` 中提供同一仓库前缀下的 `dist.tarball` 和 SHA-512 或 SHA-256 的 `dist.integrity`。读取元数据和安装包需要认证时，可通过 `ASTRONHUB_CLI_NPM_TOKEN` 提供只读 token。

进入需要添加依赖的项目目录：

```text
xthub install @types/node@26.6.5 -D
xthub install @types/node@26.6.5 -D --pm pnpm
```

临时运行，无需全局安装：

```text
npx --registry="http://22.56.110.101:19080/repository/npm-public/" xthub-cli@0.7.0 --help
pnpm --registry="http://22.56.110.101:19080/repository/npm-public/" dlx xthub-cli@0.7.0 --help
```

上面的 registry 用于下载 CLI 自身。项目依赖使用超级管理员在 xthub「系统配置 → CLI 依赖源」保存的地址。
CLI 默认连接 `http://xthub.xt.com`，可运行 `xthub config show` 检查生效地址。构建时可设置 `ASTRONHUB_DEFAULT_SKILL_REGISTRY` 覆盖安装包默认站点。安装后可用 `xthub config set skillRegistry <xthub 站点地址>` 切换站点，再用 `xthub config fetch` 查看站点配置的依赖源。
需要临时使用其他私服时，传入 `xthub install ... --registry=<npm 私服地址>`。

## 没有上传权限时本地试用

```text
npm install -g ./xthub-cli-0.7.0.tgz --ignore-scripts --no-audit --no-fund
xthub --version
```

该步骤只安装 CLI 本身。安装业务依赖、搜索/下载 Skill 时，仍需要相应的内网服务和权限。
