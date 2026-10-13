# 补齐静态解析与资源限制验收

Parent: ../map.md
Type: implementation
Status: open
Assignee:
Blocked by: 08
Spec: ../spec.md

## Work

依据 spec.md 的静态解析与动态资源策略核查已有 inspector，使用行为测试修复基础校验、元数据提取、租约/重试和资源边界缺口；新增真实或自建格式样本测试。

## Verification seams

沿用用户已定稿规格 §9/§10 的公开管理/门户 API、传输存储 SPI、inspector 任务协议与用户界面行为。断言可观察结果，不新增未经讨论的私有方法测试。
