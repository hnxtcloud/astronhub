# 核验 Windows 与 Linux 安装包静态元数据识别能力

Parent: ../map.md
Labels: wayfinder:research
Type: research
Mode: AFK
Status: resolved
Assignee: package_metadata_research
Blocked by:

## Question

以官方格式规范、工具文档或源码核验 MSI、EXE、DEB、RPM 的名称、产品版本、文件版本、完整包版本、架构和发行版信息可以如何在不执行安装程序的前提下提取。哪些字段可靠，哪些只能推测？Linux 容器中有哪些候选解析工具与依赖/许可证约束？明确 EXE 启动器架构不一定等于载荷架构、CentOS 兼容性不能只靠 el7/el9 后缀证明。补充 ZIP/TAR/AppImage 的能力边界，但不默认承诺支持。

引用一手来源，记录未知项；研究产物写单独 Markdown 并从本票链接。事实核验不选择最终技术方案、不生成安装包执行流程。


## Answer

已基于 Microsoft、Debian、RPM 官方规范/源码以及 msitools、pefile 上游核验静态提取候选，详见[安装包元数据事实研究](../research/metadata-evidence.md)。MSI、DEB、RPM 有结构化版本字段，EXE 产品版本与文件版本需分开，EXE 映像架构不能证明载荷架构，发行版字段和 el 后缀不能证明 CentOS 兼容。GPL/LGPL/MIT 范围、部署依赖和未核验项已记录，未代替产品选型或发布决策。

- 研究分支：`research/software-package-metadata`
- 提交：`d68c735d102d99ab706beeaec8baf65427c1c45f`（基于 `f263e0ea`）
- 独立 worktree 原件：`C:/Project/astronhub-research-package-metadata/docs/research/2026-09-28-software-package-metadata.md`
- 地图稳定副本：`C:/Project/astronhub/.scratch/software-center/research/metadata-evidence.md`
- 限制：未执行真实安装包测试；AppImage 官方候选链接 404、ZIP/TAR 格式未核验，均不承诺自动识别支持。RPM 文档失效链接已用官方源码替代。
