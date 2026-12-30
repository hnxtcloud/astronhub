# Windows 原生安装验收

[验收脚本](../cli/scripts/smoke-windows-native.mjs) 使用打包后的 Node CLI 和本机回环地址上的临时软件目录。一次执行覆盖一种安装器和两个版本。请分别准备 MSI、NSIS、Inno Setup 三组专用测试包，逐组在新建或已恢复到干净快照的虚拟机上验收。

## 安全预检

在装好依赖的构建机上进入 `cli`，执行 `bun run build:xthub`。在 Windows x64 上使用 x64 Node.js 22 或更高版本，保留 `scripts` 和 `dist/xthub-cli/bin` 的相对路径。在 `cli` 目录中运行以下命令。

```powershell
node --check .\scripts\smoke-windows-native.mjs
node .\scripts\smoke-windows-native.mjs --self-test
```

自测使用模拟的产品记录校验既有安装、版本不符、重复卸载登记和 MSI 升级系列冲突。三种安装器都通过真实 CLI 预览静默安装、交互安装和仅下载，验证缺少确认及交互选项冲突时的拒绝行为。此模式禁用二进制下载，没有系统安装或卸载步骤。

## Node MSI 提权确认

在普通权限终端进入 `cli`。脚本使用临时回环软件目录及仅有产品元数据的 MSI，无文件、安装动作或注册步骤。每次执行都检查预览阶段零下载，结束后清理临时目录。

```powershell
node scripts/smoke-windows-uac.mjs --preview
node scripts/smoke-windows-uac.mjs --simulate-cancel
node scripts/smoke-windows-uac.mjs --simulate-allow
```

模拟拒绝会在真实 PowerShell 进程启动安装器的位置抛出 Windows 1223，核对取消码、回执清理及再次预览。模拟批准会使用普通权限启动真实 Windows Installer，验证参数传递和测试包拒绝码。两者均不验证安全桌面。

交互验收需启用 Windows UAC。执行 `node scripts/smoke-windows-uac.mjs --cancel`，在 Windows Installer 请求中选择「否」，应识别 1223 且可以重试。执行 `node scripts/smoke-windows-uac.mjs --allow`，核对目标后选择「是」，安装器应拒绝仅含元数据的包。该检查只验证授权边界。完整安装、产品登记和升级仍按下节在隔离虚拟机验收。

## 准备专用测试包

完整验收会静默安装、升级、卸载、恢复并再次卸载软件。**只允许使用自行构建、经过审核且能完全销毁的一次性测试虚拟机和测试包**。不要使用办公电脑、真实业务安装包或来源不明的附件。脚本核对文件摘要及产品登记，安装包内部的自定义逻辑仍具有安装者权限。测试包应只创建自己的版本标记和卸载信息，禁止操作其他软件、联网、执行额外程序或要求重启。

每组测试包使用一个新的小写 UUID 作为 `fixtureId`。下文用 `NAME` 表示 `astronhub-smoke-<fixtureId>`，包括小写前缀。目录中的 `fixture.json` 要使用 UTF-8 编码，和本组的两个安装包一起从受信任构建渠道带入虚拟机。以下为 MSI 示例，请换成实际测试标识和构建时记录的两个小写 SHA-256 摘要。

```json
{
  "fixtureId": "6c2244cf-3071-4e65-acd1-e835cc05667b",
  "installer": "msi",
  "sha256": ["替换为 v1 的 64 位摘要", "替换为 v2 的 64 位摘要"],
  "productCodes": [
    "{8B530160-1656-402C-A1E4-6E37F1550151}",
    "{A5CEEFA3-E8DC-4E2D-AD83-9F011061B52A}"
  ]
}
```

三个安装器都要将软件安装至 64 位 `%ProgramFiles%\NAME`。普通文本文件 `version.txt` 的内容和卸载项的 `DisplayVersion` 依次为 `1.0.0` 和 `2.0.0`。唯一卸载项的 `DisplayName` 必须等于 `NAME`。升级后只保留新版，卸载后删除整个测试目录及其专用登记。

| 清单中的 installer | 同目录文件 | 产品身份与卸载器 |
| --- | --- | --- |
| `msi` | `v1.msi`、`v2.msi` | 两个不同的 ProductCode 按版本写入清单，使用带大括号的大写 GUID。ProductName 为 NAME。UpgradeCode 为大写的 fixtureId 并加大括号。两包的 Upgrade 表都只允许引用本组 UpgradeCode。 |
| `nsis` | `v1.exe`、`v2.exe` | 移除清单中的 productCodes。卸载项键名为 NAME，卸载器为安装目录下的 `uninstall.exe`。 |
| `inno` | `v1.exe`、`v2.exe` | 移除清单中的 productCodes。卸载项键名为 `NAME_is1`，卸载器为安装目录下的 `unins000.exe`。 |

EXE 的 `UninstallString` 必须是对应卸载器的本地绝对路径，可以带引号，不能带参数。脚本会独立检查路径、文件和 CLI 登记的卸载器散列。MSI 除了检查两个产品号，还会检查 [Upgrade 表](https://learn.microsoft.com/en-us/windows/win32/msi/upgrade-table) 和 [RelatedProducts 返回的已安装或已公布产品](https://learn.microsoft.com/en-us/windows/win32/msi/installer-relatedproducts)。遇到已有目录、产品、其他同系列产品或歧义登记时停止。

## 在隔离虚拟机中运行

1. 准备临时 Windows x64 虚拟机，使用本地管理员账户，关闭共享目录，隔离所有业务数据。复制脚本、打包的 CLI 和一组已审核的测试包后，断开虚拟网卡。保留系统自带的 Windows PowerShell、Windows Installer 和本机回环通信。
2. 仅在该虚拟机的管理员 PowerShell 中进入 `cli` 目录。明确指定本次已核对的测试 UUID。脚本同时检查虚拟机机型、提升权限、网卡状态和清单中的标识。无法确认这些条件时终止。
3. 执行以下示例。每次验收后销毁虚拟机或还原快照。失败时保留测试现场供检查，避免自行执行注册表中的卸载命令。

```powershell
$env:ASTRONHUB_WINDOWS_SMOKE_VM = '6c2244cf-3071-4e65-acd1-e835cc05667b'
try {
    node .\scripts\smoke-windows-native.mjs --disposable-vm C:\Fixtures\msi
    if ($LASTEXITCODE -ne 0) { throw 'Windows 验收失败' }
} finally {
    Remove-Item -LiteralPath Env:\ASTRONHUB_WINDOWS_SMOKE_VM
}
```

## 通过条件

- 预览和未确认调用都不创建下载会话。安装第一版后检测为 `ok`，同版本重复安装没有变更。检查更新不下载文件。
- 升级后只剩第二版。脚本核对实际版本标记、产品登记、软件来源、安装包散列和本地回执。模拟中断后，列表先显示 `pending-recovery`，再由 `repair` 验证并恢复。
- 缺少确认时拒绝卸载。正式卸载仅通过 CLI 操作已验证归属的测试产品。脚本在第二个隔离目录重放已核验的回执和安装包，检测 `missing`，验证修复需要确认。修复成功后再次卸载，最终系统和 CLI 均无该产品。整个过程只创建两个下载会话。
- 每组命令退出码为 0，并输出对应安装器的 `Windows lifecycle, detection and recovery passed`。记录安装器、操作系统版本、测试包摘要、CLI 版本和结果。只有实际运行通过的组别才算完成原生验收。
