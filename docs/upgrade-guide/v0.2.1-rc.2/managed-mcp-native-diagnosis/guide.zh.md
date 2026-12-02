---
kind: upgrade-guide
description: "平台诊断使用原生会话和 MCP 管理，不再通过 Gateway 的 ACP 执行器。"
---

# 原生平台诊断与受管理的 MCP

[English](guide.md) | 中文

## 变更

Gateway 诊断统一使用 DSH 原生会话，移除 Gateway 的 ACP 执行器及其包入口。旧 ACP 历史仍可读取，但不能恢复执行。MCP 端点必须通过 MCP 管理连接，Gateway 不再构造独立 MCP 客户端。

## 迁移

1. 从 Gateway 配置移除 `nativeExecutionEnabled`、`mcpServerName`、`mcpPath`、`dshRoot`、`acpPatchPath`、`permission`。移除对 Gateway 的 `delegated-acp`、`tool-policy` 包入口及 `delegation-policy.patch.yml` 的引用。DSH 通用 ACP 支持不变。
2. 在 Gateway 同级组合 AIOps MCP 控制器，通过 MCP 管理注册并连接端点。控制器在设置旁保存已启用名称，Gateway 启动时恢复。不得在这些文件中保存用户凭据。
3. `nativeAllowedTools` 仅配置非 MCP 的协作工具。MCP 工具受管理控制器的实时连接守卫约束；仅与可信平台来源一致的端点可收到已准入用户凭据。
4. 保留历史记录及原生归属、回执文件。旧 ACP 历史不能续聊，需新建诊断。服务端固定执行档位，旧权限答复端点返回 HTTP 409。
5. 验证新建诊断、第二轮提问、MCP 用户权限及断开服务。断开后已有 Agent 挂载必须立即禁止执行该服务工具；新连接在下次创建或恢复 Agent 时挂载。
