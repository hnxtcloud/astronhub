# 集成最新 main 并保留软件中心行为

Parent: ../map.md
Type: implementation
Status: open
Assignee:
Blocked by: 
Spec: ../spec.md

## Work

在隔离 integration 分支合并 main a3c7e940，解决冲突并重新生成 OpenAPI 类型，保留套件等上游功能与软件中心入口；不修改原工作区合并现场。

## Verification seams

沿用用户已定稿规格 §9/§10 的公开管理/门户 API、传输存储 SPI、inspector 任务协议与用户界面行为。断言可观察结果，不新增未经讨论的私有方法测试。
