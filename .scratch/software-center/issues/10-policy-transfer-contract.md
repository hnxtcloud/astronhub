# 补齐动态策略与传输治理验收

Parent: ../map.md
Type: implementation
Status: open
Assignee:
Blocked by: 08
Spec: ../spec.md

## Work

依据 spec.md 核查后台动态策略、策略快照、配额、分片、下载续传和删除治理，通过公开 API/服务/存储 SPI 行为测试修复遗漏。

## Verification seams

沿用用户已定稿规格 §9/§10 的公开管理/门户 API、传输存储 SPI、inspector 任务协议与用户界面行为。断言可观察结果，不新增未经讨论的私有方法测试。
