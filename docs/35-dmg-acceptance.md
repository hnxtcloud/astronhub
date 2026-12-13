# macOS DMG 生命周期验收

用 [smoke-dmg.mjs](../cli/scripts/smoke-dmg.mjs) 在一次性 macOS 账号或虚拟机上验证打包后的 AstronHub CLI。脚本生成两个只会立即退出的测试应用，验收时不会启动它们。测试目录、模拟站点、凭据和安装记录都独立于用户环境，测试不写入 `/Applications` 或 `~/Applications`。

## 准备

- 使用普通用户，准备 Node.js 22 以上版本、Bun、项目依赖和 Xcode 命令行工具。需要能运行 `clang`、`hdiutil`、`ditto`、`codesign`、`spctl` 并挂载只读磁盘映像。签名和公证步骤使用组织批准的 Mac 发布环境。
- 真实 CLI 在复制应用后检查签名和系统信任。测试样品也必须通过这两项检查。保持 Gatekeeper 和组织安全策略原样，不使用管理员权限或信任例外。
- 下列命令从仓库根目录开始，后续操作留在 `cli` 目录和同一用户会话中。

```sh
cd cli
bun run build:astronhub
FIXTURES="$(ASTRONHUB_SMOKE=1 node scripts/smoke-dmg.mjs --prepare)"
printf '%s\n' "$FIXTURES"
```

`--prepare` 在系统临时目录中新建 `astronhub-dmg-source-*`，包含 `fixture.c` 和 `1.0.0`、`2.0.0` 两个目录。每个版本只生成一个 `AstronHubDmgFixture.app`。源码为 `int main(void) { return 0; }`，版本写入各自的属性列表与 `Contents/Resources/version.txt`。保留该目录用于下一步。

## 签名和公证

脚本不读取签名凭据，不向外部提交文件。按现有发布流程处理两个测试应用。以下为使用 Apple 发布工具的示例，`SIGN_IDENTITY` 指向已授权的 Developer ID Application 签名身份，`NOTARY_PROFILE` 指向已配置的钥匙串公证配置。只有在获准将这两个测试归档提交给 Apple 的环境中才执行公证提交命令。隔离网络可由发布团队在受批准的签名环境完成，再将两份已签名并附加公证票据的应用放回上述测试目录中的原位置。

```sh
for VERSION in 1.0.0 2.0.0; do
  APP="$FIXTURES/$VERSION/AstronHubDmgFixture.app"
  ZIP="$FIXTURES/fixture-$VERSION.zip"
  /usr/bin/codesign --force --sign "$SIGN_IDENTITY" --timestamp -o runtime "$APP" || break
  /usr/bin/ditto -c -k --keepParent "$APP" "$ZIP" || break
  /usr/bin/xcrun notarytool submit "$ZIP" --keychain-profile "$NOTARY_PROFILE" --wait || break
  /usr/bin/xcrun stapler staple "$APP" || break
  /usr/bin/codesign --verify --deep --strict "$APP" || break
  /usr/sbin/spctl --assess --type execute "$APP" || break
done
```

确认两个版本的公证结果均为 `Accepted`，两次本机评估均成功。参考 Apple 的[分发签名流程](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac/)、[自定义公证流程](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/)和[磁盘映像打包说明](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution)。

## 执行与判定

```sh
ASTRONHUB_SMOKE=1 node scripts/smoke-dmg.mjs --run "$FIXTURES"
```

脚本只接受本机临时目录下由准备步骤创建的样品目录结构。它复制并验证两个版本，另在临时副本中篡改已签名资源，随后用 `hdiutil` 生成三个 DMG。模拟市场只监听 `127.0.0.1` 的随机端口。CLI 子进程使用单独的 `HOME` 和 `ASTRONHUB_HOME`。真实的安装、更新、恢复与卸载命令均指向 `software:dmg-fixture`。

| 场景 | 通过条件 |
| --- | --- |
| 安装预览与安装 | `--dry-run` 不下载、不安装。正式安装 1.0.0 后校验清单、摘要、版本标记、签名和系统信任，重复安装不再下载。 |
| 升级失败 | `update --check` 发现 2.0.0。模拟站点提供摘要正确但应用签名已损坏的 DMG，CLI 在 `codesign` 检查失败，1.0.0 保持完整。 |
| 升级中断恢复 | 模拟旧目录已改名但新目录尚未就位的状态，`list` 显示 `pending-recovery`，`repair` 恢复 1.0.0。正常升级后再模拟新目录已经就位但旧备份尚未清除，`repair` 保留 2.0.0 并清除旧备份。两个场景都使用测试目录重现文件状态，不会中断系统服务。 |
| 本地修改保护 | 修改受管应用内的版本文件后显示 `modified`，普通更新和卸载均拒绝执行，保留修改。恢复原字节后重新验证签名、信任和受管状态。 |
| 卸载与清理 | 预览保留应用，正式卸载后清单和站点软件目录为空，整个测试共下载三次。 |

**验收通过**要求退出码为 0 且输出 `DMG lifecycle and recovery passed`。非 macOS 或未设置 `ASTRONHUB_SMOKE=1` 时输出 `SKIP`，不计入实机通过。保留 macOS 版本、CPU 架构、Node 版本、CLI 构建标识、测试输出和退出码作为验收记录。

成功后脚本只删除本次新建的 `astronhub-dmg-test-*` 工作目录，保留准备的样品。失败时保留现场并输出测试目录。先用 `hdiutil info` 检查该目录下的 `.volume-*` 挂载点，若仍挂载则使用 `hdiutil detach` 卸载对应的测试卷。确认无挂载后再清理本次测试和准备目录，避免递归删除仍有活动挂载点的目录。
