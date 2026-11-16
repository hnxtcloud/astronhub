# 补齐上传与下载发起审计

Parent: ../map.md
Type: implementation
Status: done
Assignee: implement_transfer_audit
Blocked by: none (10 merged at c354832f)
Spec: ../spec.md

## Work

落实规格的审计优先与事务可靠性：上传会话建立、完成/取消，以及逻辑下载发起记录持久审计；完成重试、分片重传和同下载会话 Range 续传不重复记业务事件。不记录凭据或文件字节；保存真实操作者、目标、必要摘要、时间与可用请求上下文。现有发布/确认/治理审计继续保留。

## Verification seams

公开应用服务/API 验证审计和业务记录同事务、完成重试不重复、下载续传不重复、新逻辑会话独立记录；失败操作不得留成功审计。保持控制器仅处理传输。依据 AGENTS.md Audit first 与 spec.md §6、§9。

## Implementation evidence (2026-10-13)

Worktree: `C:/Project/astronhub-impl-audit`, branch `codex/software-center-transfer-audit`; based on merged transfer ticket 10 at `c354832f`.

- `software.upload.create`, `software.upload.complete`, `software.upload.cancel` and `software.download.start` reuse `AuditLogService` and persist in the logical operation's database transaction. The audit adapter requires an existing transaction.
- Completion writes once inside the locked completion transaction. Already-completed replay returns before auditing; chunk retransmits and Range requests do not create business audit events. Each new logical download session writes its own event.
- Audit summaries contain the authenticated owner/reader, upload or package target, authoritative size/hash or policy revision, timestamp and available request ID/IP/User-Agent. Authorization/cookies, storage references, URLs and file bytes are excluded; request metadata is bounded to audit column sizes.
- Public application-service operations and the existing administrator audit query API are the acceptance seams. Initial red reproduced an empty audit query after upload creation; lifecycle red reproduced missing completion events. Both went green after implementation.
- Real H2 audit INSERT rejection rolls back business state and quota alongside the audit, and failed publication-state checks do not emit a download-start success.
- The fault test exposed Local completion retry reading already-deleted chunks after a database rollback. Recovery now streams the atomically renamed immutable target to recompute actual length/SHA-256 before finalization; the application still checks expected length and keeps reserved quota until the database transaction commits.

Verification: 36 focused tests passed (3 audit integration, 8 transfer integration, 7 Local storage, 7 upload controller, 11 download controller). The recovery test additionally checks the independent known SHA-256 and 4-byte length after rollback/retry; final audit rerun passed. Maven used `-pl skillhub-app -am`, `-Dsurefire.failIfNoSpecifiedTests=false`, with targeted `-Dtest` selections. `git diff --check` passed. PostgreSQL/full staging/load acceptance remains with integration ticket 12. This ticket does not claim disk-tampering authentication from an unpersisted expected full-file digest, or solve the pre-existing provider-initiation orphan window if upload admission rolls back after `initiateUpload`; these remain integration-review observations.

Final handoff: merged integration through 33504f9e (runtime nodes and streaming boundaries); all 3 audit integration tests passed again on the merged code. Implementation commit: 441a1c82.
