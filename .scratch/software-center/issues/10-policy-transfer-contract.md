# 补齐动态策略与传输治理验收

Parent: ../map.md
Type: implementation
Status: closed
Assignee: /root/implement_policy_transfer
Blocked by:
Spec: ../spec.md

## Work

依据 spec.md 核查后台动态策略、策略快照、配额、分片、下载续传和删除治理，通过公开 API/服务/存储 SPI 行为测试修复遗漏。

## Verification seams

沿用用户已定稿规格 §9/§10 的公开管理/门户 API、传输存储 SPI、inspector 任务协议与用户界面行为。断言可观察结果，不新增未经讨论的私有方法测试。

## Implementation evidence (2026-10-13)

Worktree: `C:/Project/astronhub-impl-transfer`, branch `codex/software-policy-transfer`.

- Policy validation red: zero chunk size accepted and multipart ceiling overflow; fixed positive/bounded durations and safe part arithmetic. Validator 11 tests passed.
- Policy optimistic rollback now requires `expectedRevision`; policy publication/admission serialize on a shared native `FOR UPDATE` row lock. Policy service 9 tests passed.
- S3 completion retry now recovers `NoSuchUpload` by hashing the existing immutable object. Abort failure remains visible to accounting. Storage 9 tests passed.
- Declared digest is checked before manifest/provider mutation under the session lock. Acceptance verifies rejected bytes leave an empty manifest and corrected retry succeeds.
- Durable package deletion records request/tombstone and keeps retries and quota on failure. Renewable database read leases let existing streams finish and expire after backend crashes. Acceptance verifies live-reader deferral, final tombstone and quota release.
- Duplicate completion cleanup red showed 6 bytes dropping incorrectly to 3 when deletion failed. Transactional reclamation now retains the durable session and all 6 bytes until storage retry succeeds; acceptance passed.
- Cleanup uses its own transactional service rather than self-invoked transactional task methods, and samples dynamic scan cadence without changing session deadlines. Completion retention is persisted, including a V70 legacy-session backfill.
- V70 also adds the missing `software_download_session.updated_at` found by the parent PostgreSQL schema-validation run.

- Final retention/replay, transfer integration, policy, storage and controller regression: 72 tests passed. Quota overflow red reproduced an accepted reservation after signed-long overflow; subtraction-based admission fixed it and all 8 quota tests passed.
- Commands: `mvn.cmd -f server/pom.xml -pl skillhub-app -am test -Dtest=SoftwareTransferIntegrationTest,SoftwarePolicyServiceTest,SoftwarePolicyValidatorTest,SoftwareUploadSessionServiceTest,S3SoftwareTransferStorageTest,LocalSoftwareTransferStorageTest,SoftwareUploadControllerTest,SoftwareSettingsControllerTest -Dsurefire.failIfNoSpecifiedTests=false`; separate same-module run with `-Dtest=SoftwareQuotaServiceTest`.

Handoff verification: merged integration through `64b84499` (including inspector and UI); all 80 focused tests passed after the code merge. The final integration merge contained documentation only. `git diff --check` passed. PostgreSQL V70/real Local+S3/full staging/large-file load acceptance belongs to integration ticket 12. Runtime backend-node capability registry and usage-impact preview belong to follow-on ticket 13; worker capability provider belongs to ticket 09. `SoftwarePolicyCapabilityValidator` is the common extension seam for update/rollback/preview. Dedicated upload/download audit coverage belongs to ticket 14. Those follow-on acceptances remain open; this ticket's core patch is complete.
