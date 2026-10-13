# 补齐上传与下载发起审计

Parent: ../map.md
Type: implementation
Status: open
Assignee:
Blocked by: 10
Spec: ../spec.md

## Work

落实规格的审计优先与事务可靠性：上传会话建立、完成/取消，以及逻辑下载发起记录持久审计；完成重试、分片重传和同下载会话 Range 续传不重复记业务事件。不记录凭据或文件字节；保存真实操作者、目标、必要摘要、时间与可用请求上下文。现有发布/确认/治理审计继续保留。

## Verification seams

公开应用服务/API 验证审计和业务记录同事务、完成重试不重复、下载续传不重复、新逻辑会话独立记录；失败操作不得留成功审计。保持控制器仅处理传输。依据 AGENTS.md Audit first 与 spec.md §6、§9。
