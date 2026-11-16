# 软件中心安装包元数据静态识别：事实核验

日期：2026-09-28。范围：为 wayfinder 提供事实依据，不选择最终解析技术、不实现功能，也不决定管理员发布规则。本文的“可靠”指字段在格式中的语义明确，不代表包来源可信或实际兼容。

## 核验结果

| 格式 | 静态可读字段和候选方法 | 解释边界 |
| --- | --- | --- |
| MSI | 读取 Property 表的 ProductName、ProductVersion、Manufacturer；用 `msiinfo export <file> Property` 导出表，用 `msiinfo suminfo <file>` 读取摘要中的 Template 平台声明。[1][2][3] | ProductVersion 是产品版本，Windows Installer 按前三段 major.minor.build 处理，不能假定与网页展示版本完全一致。Template 表示安装数据库的平台兼容声明，不是逐文件载荷架构清单。 |
| EXE / PE | VERSIONINFO 包含数值 FILEVERSION、PRODUCTVERSION，以及字符串 FileVersion、ProductVersion、ProductName 等；PE COFF Machine 可读当前映像的 CPU 类型。Linux 可用 pefile 读取资源和头部。[4][5][6] | 文件可能缺失版本资源、字符串与数值不一致或包含多个语言块。Machine 描述当前 EXE；若它是启动器，不能据此推定内嵌/下载载荷架构。产品版本与文件版本必须分别保留。 |
| DEB | `dpkg-deb --field <file> Package Version Architecture` 读取包 control；标准二进制包有 Package、Version、Architecture，亦可读取 Depends 等依赖。[7][8] | 完整 Version 为 `[epoch:]upstream_version[-debian_revision]`，必须保留 epoch 和发行修订。Architecture 可以是 all；不能默认是某种 CPU。发行版版本并非所有二进制包都有的标准必填字段。 |
| RPM | `rpm -qp --queryformat` 查询未安装的包；NAME、VERSION、RELEASE、EPOCH、ARCH，以及存在时的 DISTRIBUTION 等头字段可提取。[9][10][11] | 软件版本 VERSION 与打包修订 RELEASE 分开；保留 `[EPOCH:]VERSION-RELEASE`。缺省 epoch 在 RPM 比较语义中为 0，但原始缺省状态可单独保存。DISTRIBUTION 或 `.el7/.el9` 仅可作提示，不是 CentOS 兼容证明。 |

上述 EXE 启动器限制、发行版兼容限制是由字段定义得出的工程判断：所查规范没有提供“该包一定能在指定目标机器安装运行”的证明机制。实际兼容还需发布者说明、依赖和目标系统验证。元数据提取成功也不等于安全扫描通过。

## Linux 解析候选及部署约束

| 候选 | 已核验事实 | 尚未核验 |
| --- | --- | --- |
| msitools 的 msiinfo | 上游源码有 export 和 suminfo 子命令；msiinfo.c 声明 GPL-2.0-or-later。当前构建声明 GLib/GObject/GIO、libgsf、libgcab、libxml 等依赖。[3][12] | 选定 Linux 镜像的发行版包版本、运行时依赖闭包、每个组件完整许可证和镜像体积；不能把单文件许可推广成所有库的许可。 |
| pefile | 官方 README 声明跨平台 Python、无外部模块依赖，支持 Windows/macOS/Linux；LICENSE 为 MIT。[6][13] | 选定版本 Python 支持范围、异常 PE 覆盖率、签名校验能力及资源消耗；读取元数据不代表验证数字签名。 |
| dpkg-deb | 官方手册有 --field 查询功能；项目 COPYING 为 GPL v2 文本。[7][14] | 所选发行版二进制及其组件的准确许可声明和运行依赖；本文不据 COPYING 单独断言全部文件均为同一许可。 |
| rpm CLI / librpm | 官方查询文档支持查询未安装包。项目 COPYING 说明整个代码库 GPL-2.0-or-later，部分库代码另可按 LGPL-2.0-or-later 分发，须按范围核验。[9][15] | 最终镜像 RPM 版本与压缩/加密库依赖、CLI 与库选型、镜像分发合规清单。 |

这些是候选方案，不要求在 Windows 宿主运行分析，也不要求复用现有安全扫描服务。没有执行安装包或安装任何新工具。本文仅依据官方文档/源码，没有用真实安装包运行验证上述命令。

## ZIP、TAR 与 AppImage 边界

- ZIP/TAR 第一版自动识别能力尚未核验。规划上可以在确定清单约定后读取版本，或在限定文件范围读取内嵌包；本文不承诺任意压缩包都有统一应用版本。文件名推测应与格式元数据区分。
- AppImage 两个候选官方文档地址返回 404，未完成格式与版本清单核验，因此不承诺识别率、工具或提取命令。尤其不能以运行上传的 AppImage 自提取命令替代静态解析。
- 隔离、禁网、时间/内存/解压预算和解析失败后是否允许人工发布仍是待决策的产品与运行规则；不在这份事实研究中替用户确定。

## 建模与验收建议（待决策）

保留 raw 字段、来源字段名、解析器版本、告警与管理员最终填写值。软件展示版本与包完整版本分开；架构区分直接包声明、EXE 映像架构和管理员确认的目标架构。不要把 Linux 包版本强制转为 SemVer。

后续实施前至少需要真实 MSI、无版本 EXE、启动器 EXE、带 epoch 的 DEB/RPM、损坏文件与超预算样本验证。当前未测正确率、吞吐、大文件性能，不能据本研究给出成功率承诺。

## 一手来源

以下成功访问于 2026-09-28；GitHub master/main 链接会变化，实施时应固定依赖版本及来源提交。

1. Microsoft [ProductVersion property](https://learn.microsoft.com/en-us/windows/win32/msi/productversion)。
2. Microsoft [Template Summary property](https://learn.microsoft.com/en-us/windows/win32/msi/template-summary)。
3. GNOME [msitools msiinfo.c](https://github.com/GNOME/msitools/blob/master/tools/msiinfo.c)：命令实现、导出表和摘要读取、文件头许可证。Property 表名称及通用导出方法以此源码为候选，ProductName/Manufacturer 字段本轮未单独打开对应 Microsoft 页面验证。
4. Microsoft [VERSIONINFO resource](https://learn.microsoft.com/en-us/windows/win32/menurc/versioninfo-resource)。
5. Microsoft [PE Format](https://learn.microsoft.com/en-us/windows/win32/debug/pe-format)：COFF Machine 定义。
6. pefile [README](https://github.com/erocarrera/pefile/blob/master/README.md)。
7. Debian [dpkg-deb(1)](https://manpages.debian.org/bookworm/dpkg/dpkg-deb.1.en.html)。
8. Debian Policy [Control files and their fields](https://www.debian.org/doc/debian-policy/ch-controlfields.html)：二进制包字段、版本与架构。
9. RPM [rpm(8) 官方手册源码](https://github.com/rpm-software-management/rpm/blob/master/docs/man/rpm.8.scd)：query、package、queryformat。
10. RPM [rpm-version(7) 官方手册源码](https://github.com/rpm-software-management/rpm/blob/master/docs/man/rpm-version.7.scd)。
11. RPM [rpmtag.h](https://github.com/rpm-software-management/rpm/blob/master/include/rpm/rpmtag.h)：字段定义。
12. GNOME [msitools meson.build](https://github.com/GNOME/msitools/blob/master/meson.build)。
13. pefile [LICENSE](https://github.com/erocarrera/pefile/blob/master/LICENSE)。
14. dpkg 作者维护仓库 [COPYING](https://github.com/guillemj/dpkg/blob/main/COPYING)。
15. RPM [COPYING](https://github.com/rpm-software-management/rpm/blob/master/COPYING)。

访问限制：`rpm.org/docs/4.19.x/man/rpm.8.html` 与所试 6.0 路径返回 404，已改用 RPM 官方仓库手册；msitools 根目录 COPYING 返回 404，仅引用已访问源码文件许可证；AppImage `packaging-guide/optional/metadata.html` 与 `reference/appimage.type2.html` 返回 404，未继续扩展研究。ZIP/TAR 本轮未查格式规范。

研究保留位置：分支 research/software-package-metadata；提交 d68c735d102d99ab706beeaec8baf65427c1c45f；原件 C:/Project/astronhub-research-package-metadata/docs/research/2026-09-28-software-package-metadata.md。当前文件为主地图的稳定阅读副本。
