# 软件中心实施验收记录

状态：进行中。此文件记录实际结果，不代替规格或未完成的评审。

## 环境与边界

- 集成分支：`codex/software-center-integration`；原始工作目录中未完成的 merge/index 未修改。
- 2026-10-13，Windows 16 GiB 开发机；Java 21，PostgreSQL 16，Redis 7，WSL Docker；Linux inspector 1 CPU/1 GiB、只读根文件系统。
- 以下首轮结果基于 `8b91582e`；评审修复后的受影响检查仍需复测。
- 大文件样本由 `scripts/software-center-fixture.py` 生成，准确大小 5,368,709,120 字节（5 GiB）。ZIP 通过基础检查后要求人工元数据，`METADATA_FAILED / parser.manualMetadataRequired` 为该格式预期结果。

## 已完成的首轮检查

| 检查 | 实际结果 |
| --- | --- |
| 前端全量 Vitest | 230 个文件、941 项用例通过 |
| 后端构建 | 全模块 package 成功 |
| PostgreSQL | V1–V73（当时 V71 尚未使用）迁移及 Hibernate validate 成功；后续 V71/V74 修复需验证 |
| 基础 HTTP smoke | 15 通过、0 失败 |
| Inspector 镜像 | 构建成功；msitools 0.101+repack-1、rpm 4.18.0+dfsg-1+deb12u1、dpkg 1.21.22 |
| Scanner 镜像 | 基于当前上游的 cisco-ai-skill-scanner 2.1.0 构建成功 |
| 5 GiB 隔离解析 | 357.487 秒；最大 RSS 21,880 KiB；预期人工元数据结果 |
| 实际权限 | 匿名目录 401；local 普通用户目录 200；普通用户管理接口 403 |
| Local 小文件链路 | 上传、真实 inspector、人工确认、发布、HEAD、206、416、SHA-256、完成重试通过；清理断言暴露下架 400 状态码问题，已交评审修复 |

## Local 5 GiB 并发验收

命令：`python scripts/software-center-acceptance.py --file .scratch/software-boundary-5g.zip --format zip --coexist --uploads 2 --downloads 20 --inspection-timeout 1800 --label local-boundary`

- 先发布一份 5 GiB 样本，再维持 20 路下载并执行两路 5 GiB 上传及真实解析。
- 首份上传到可发布耗时 712.166 秒；随后并发阶段 3,030.719 秒。
- 50 次完整下载全部完成 SHA-256 比对（合计 250 GiB）；最长一次 1,912.826 秒。
- 三份包均在第一次解析尝试完成基础检查、人工确认与发布。
- 采样峰值后端 RSS 958,136,320 字节（约 914 MiB），最低 C: 余量 19,692,064,768 字节（约 18.3 GiB）；JVM 堆上限 512 MiB。
- 这是同机回环、并行构建/测试和内存紧张条件下的功能与资源观测，不能据此承诺生产吞吐或网络性能。采样存在两段间隔，峰值是观测值。
- 原始结果：`.scratch/acceptance-local-boundary.log`；资源采样：`.scratch/acceptance-local-resources.jsonl`；原始大文件不提交到 Git。

## 首轮全量后端回归与待复测项

依赖模块全部通过；app 共 1,090 项，7 失败、10 环境错误、1 跳过，不能标记整套通过。

- 1 项迁移连续性失败：V71 缺失。修复代理将补有实际作用的上传对象唯一约束。
- 6 项解析集成测试失败：worker 注册准备与 ZIP 必须执行基础检查的旧预期需要同步，并保留生产校验。
- 10 个 PostgreSQL Testcontainers 测试类最初未找到 Docker；补齐测试连接并设置 Docker API 1.44 后，41 项用例全部通过（2 分 28 秒），日志 `.scratch/acceptance-docker-tests.log`。
- standards/spec 两轴评审中的全部发现由同一个实现代理修复；闭环前不关闭实施票 11/12。

Local 样本包 1–5 已通过治理 API 下架并永久删除，五个墓碑均 `COMPLETED`，磁盘余量恢复约 33 GiB；未直接删除存储目录来绕过补偿流程。

## 待完成

评审修复合并与复核、最终 API 类型生成、S3/MinIO 并发验收、双实例动态配置与故障检查、容器化 staging 回归、最终受影响测试与测试资源清理。

## 最终回归与评审后复测（2026-10-14）

- `make test-backend-app` 全模块 BUILD SUCCESS；app 1,124 项、0 失败、0 错误、1 跳过。使用真实 PostgreSQL Testcontainers，Docker API 1.44；日志 `.scratch/acceptance-backend-final.log`。
- 前端全量 230 文件、943 项通过；全量 ESLint、TypeScript 检查通过。生产构建在 Node 2 GiB 堆限制下通过（之前 768 MiB 堆构建 OOM，不计成功）。
- 评审后 Local 小文件上传、解析、发布、HEAD/206/416、哈希、下架阻断及永久删除通过：`.scratch/acceptance-local-reviewed.log`。
- 评审后 Local 5 GiB 单链路复测通过：上传/解析 310.672 秒、下载 116.283 秒，哈希匹配且治理清理完成；`.scratch/acceptance-local-reviewed-boundary.log`。
- 新建 S3 数据库正常执行 V1–V74 迁移。容器化后端、Nginx、scanner、隔离 inspector 启动成功；使用本机 MinIO，属于替代 staging 环境，不能等同声称 `make staging` 已通过。
- 浏览器已验证 Nginx 登录、软件中心独立导航及 Linux/X86_64 筛选；目录当前无已发布样本，详情推荐和动态配置最终 UI 验收仍待完成。
- 空 MinIO 桶首次软件上传发现 auto-create 未复用问题；提交 `14c2cc68` 已补共享建桶流程，44 项 storage 测试通过并成功 package。

### 当前阻塞与未完成项

自动审批拒绝了使用新 jar 启动本机 8080 S3 后端的操作，仅给出 `blocked by policy`，未给具体理由。未尝试替代方式绕过。最终空桶软件上传、S3 5 GiB/20 下载/2 上传并发验收、双实例动态配置、下载文档 schema 再生成仍未完成，因此实施票 11/12 不关闭。新修复尚不能声称通过真实 S3 验收。

测试服务、MinIO 数据和大文件样本暂保留以便恢复验收；集成分支保留为交付目录，原工作目录的 merge/index 未改动。

最终补充修复已合并为 3cc635f9；spec/standards 两轴复核均无剩余可行动源码发现。真实运行验收与生成文档仍按上述待办保留。
