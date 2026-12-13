# New API 和 WeKnora 企业联调验收

在能访问现有企业服务的内网终端，使用 Node 22 或更高版本和已审核的 AstronHub CLI 发行包执行。脚本默认跳过。它只读取模型目录、令牌额度、知识库列表及详情，并向 WeKnora 提交限定知识库的只读检索。不会发起模型生成、使用 `--probe`、修改服务配置或保存本地模型及知识库选择。知识检索仍可能消耗 WeKnora 部署自身的检索资源。

## 准备测试值

预先在企业控制台核对一个可用模型、它公开声明的端点类型、测试令牌额度及一个可见知识库。选择可重复检出的无敏感内容测试文档，约定查询文本和结果中必须出现的唯一标记。如需验证隔离，另选一个**已确认存在**且该测试令牌无权读取的知识库。

在受控会话内通过现有凭据管理方式注入环境变量。密钥只放在对应服务的密钥变量中，不放入 URL、查询、项目文件、命令参数或验收记录。

| 变量 | 约定 |
| --- | --- |
| `ASTRONHUB_NEW_API_URL`、`ASTRONHUB_NEW_API_KEY` | 测试令牌及其所属服务地址。可带部署前缀和末尾的 `/v1`。 |
| `ASTRONHUB_WEKNORA_URL`、`ASTRONHUB_WEKNORA_KEY` | 测试令牌及其所属服务地址。可带部署前缀和末尾的 `/api/v1`。 |
| `ASTRONHUB_EXPECT_MODEL` | 预期可见的完整模型 ID。 |
| `ASTRONHUB_EXPECT_ENDPOINT` | 模型详情 `supported_endpoint_types` 中必须出现的精确字符串。按企业部署返回值填写。 |
| `ASTRONHUB_EXPECT_QUOTA` | 有限额度填原始 `total_available` 的精确数值或下限，如 `>=100`。无限额填 `unlimited`。 |
| `ASTRONHUB_EXPECT_KB` | 可访问知识库 ID。 |
| `ASTRONHUB_AI_QUERY`、`ASTRONHUB_EXPECT_HIT` | 测试查询文本和检索段落中应包含的标记，区分大小写。 |
| `ASTRONHUB_DENIED_KB` | 可选，已知无权访问的另一知识库 ID。省略时结果会显式标记隔离检查已跳过。 |

默认要求 HTTPS，本地回环测试可使用 HTTP。内网私有证书可通过 `NODE_EXTRA_CA_CERTS` 指定受信任的证书文件。仅在经确认允许明文传输测试凭据的隔离网络中，才设置 `ASTRONHUB_ENTERPRISE_ALLOW_HTTP=1`。脚本拒绝带用户名、密码、查询或片段的端点地址。

## 运行与判断

从仓库根目录执行。未传路径时使用 `cli/dist/astronhub-cli/bin/astronhub.mjs`。若验收独立分发包，可在脚本名后传入解包后可信的 `bin/astronhub.mjs` 路径。该文件会接收测试凭据。

```powershell
$env:ASTRONHUB_ENTERPRISE_AI = '1'
try {
    node cli/scripts/smoke-enterprise-ai.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Enterprise acceptance failed' }
} finally {
    Remove-Item Env:ASTRONHUB_ENTERPRISE_AI
}
```

脚本输出一行 JSON，只保留状态、已通过步骤、失败阶段和固定原因。两类服务的子进程分别只接收各自对应的凭据。脚本不输出原始 CLI 内容、网址、模型 ID、知识库 ID、金额、查询或检索文本。请在验收记录中另行登记所用发行包摘要、服务部署版本和测试时间。

- `status=skipped` 且退出码为 0 表示未开通本次联调，不能记为通过。
- `status=passed` 且退出码为 0 表示所选模型在目录和详情中可见、端点声明吻合、目录检查通过、令牌额度符合预期、目标知识库可列出并打开，前 10 条检索结果中有预期标记，且每条都明确归属目标知识库。
- 配置了拒绝访问的知识库时，还要求其在列表中不可见，详情和检索均返回 HTTP 403 或 404。拒绝访问的检索使用相同的测试查询。只有 `negativeAccess=passed` 才说明此项已执行通过。认证失败、网络异常、空结果或 HTTP 500 均不能代替访问拒绝。
- `status=failed` 时退出码为 1。按 `stage` 检查相应服务的部署前缀、令牌权限、模型端点元数据、额度单位、检索命中或知识库归属字段。部分旧版本未返回所属知识库 ID 时，验收会保守失败。

验收范围只覆盖这些接口和指定的测试身份。模型目录中的端点声明不证明实际推理可用。此脚本不执行计费推理，也不会用线上生成请求来确认模型能力。
