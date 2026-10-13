# 补齐静态解析与资源限制验收

Parent: ../map.md
Type: implementation
Status: complete
Assignee: implement_inspector
Blocked by:
Spec: ../spec.md

## Work

依据 spec.md 的静态解析与动态资源策略核查已有 inspector，使用行为测试修复基础校验、元数据提取、租约/重试和资源边界缺口；新增真实或自建格式样本测试。

## Verification seams

沿用用户已定稿规格 §9/§10 的公开管理/门户 API、传输存储 SPI、inspector 任务协议与用户界面行为。断言可观察结果，不新增未经讨论的私有方法测试。

## Implementation evidence (2026-10-13)

- Every format, including manual ZIP/TAR metadata formats, receives a persistent validation task. Missing/incomplete/basic-failed inspections block confirmation.
- ZIP and compressed TAR are streamed with path/type, entry and expansion bounds; compressed footers are consumed to validate CRC/integrity. Truncated AR and PE data fail closed.
- MSI first opens its database with msitools; Property extraction follows actual tabular IDT format. RPM digest validation precedes queries. Tool validation rejection is BASIC_FAILED; extraction-only failure remains manually resolvable.
- EXE reads only bounded section metadata/resources. Command output is bounded while produced.
- Linux spawned attempt process enforces address-space/CPU ceilings. Parent deadline includes content download and kills the process group. Non-POSIX resource isolation fails closed.
- Expired attempts cannot heartbeat or submit results. Mutating task operations lock the row; exhausted expired leases cannot be reclaimed as fresh work, and reclaimed attempts retain history.
- Worker claim count is checked under the shared policy admission lock. Sixteen lightweight pollers use the same worker identity, allowing dynamic policy limits of 1–16 without interrupting admitted attempts.

### Tests

- Linux: `PYTHONPATH=inspector python3 -m pytest inspector/tests -q`: 44 passed, 1 skipped (Windows-only fallback test). Includes real msibuild MSI, dpkg-deb DEB, rpmbuild RPM, malformed archives, expansion bounds, footer corruption, memory and total-deadline tests.
- Maven focused public service tests (19 inspection + 14 package) cover confirmation gating, archive task creation, concurrency admission, persisted attempts, retry budgets and human confirmation preservation. Maven command includes dependent modules (`-am`).
- Red evidence observed: valid manual archives originally rejected; malformed MSI/RPM mapped INFRA; truncated PE raised uncaught struct error; oversized PE resource produced METADATA_FAILED; truncated AR passed; gzip footer corruption passed; missing task confirmation passed; worker ignored unsupported isolation; concurrency claim exceeded policy; expired tokens extended leases; reclaimed attempts disappeared from history. All corresponding regression cases now pass.

### Limits of this evidence

Real fixture tools ran under WSL Linux, not inside the final deployment image. Full PostgreSQL concurrent admission, Docker/Nginx wiring and 5 GiB/20-download coexistence remain integration acceptance responsibilities. The synthetic MSI fixture proves database/IDT handling, not exhaustive validation of every vendor's embedded cabinet or custom installer layout. No claim of malware scanning or installation compatibility is made.
