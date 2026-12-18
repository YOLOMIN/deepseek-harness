---
description: "通用平台智能运维控制台的 MCP 接口管理：Nacos MCP 注册中心清单合并实时连接状态，经 aiopsMcp 命名空间动态挂载/卸载 mcp-client。"
kind: "package-reference"
---

# @deepseek-ai/dsh-aiops-mcp-controller

[English](README.md) | 中文

## 概述

为通用平台智能运维控制台挂载 MCP 接口管理能力。控制器从部署的 Nacos MCP 注册中心读面（`/v0/servers`）拉取清单，与本机实时连接状态合并，并经 `aiopsMcp` Remote 命名空间提供连接/断开。连接先对端点握手（initialize + tools/list）并批准能力。控制台主动连接、注册和设置测试通过 Gateway 的平台身份映射解析当前 Remote Peer，不接受浏览器自报用户名；只有启动恢复等后台工作使用预留管理账户。仅在已准入的 Agent 作用域中挂载 `dsh-mcp-client`，向可信平台来源携带当前用户凭据。同一 Agent、服务器和连接配置的连续或并发挂载共用一个客户端，不同 Agent 保留独立挂载；连接配置变化时先释放旧客户端再创建新客户端，不发布共享的宿主特权客户端。断开立即撤销挂载和执行权限。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在 Web 组合中挂载 `@deepseek-ai/dsh-aiops-mcp-controller`（见 `aiops.patch.yml`）。配置字段：`registryOrigin`（必填，如 `http://registry.example.test:9080`）、`namespaceId`（默认 `public`）、`authToken`（默认空；连接时以 Bearer 携带的对接口令）、`consoleOrigin`/`consoleUsername`/`consolePassword`（注册/注销写入所用的 Nacos 控制台账号）、`settingsPath`（默认 `~/.dsh/aiops-mcp-registry.json`）、`requestTimeoutMs`（默认 15000）、`consoleTimeoutMs`（默认 60000；控制台写入在高负载下更慢）。控制台经 `ctx.remote.aiopsMcp.list` 查询、`detail` 查看详情、按名称连接/断开，经 `register`（先握手端点发现工具清单再写控制台 API）/ `unregister` 注册与注销。注册中心配置弹窗与调用开关经 `getSettings`/`saveSettings` 读写；覆盖值持久化在 DSH 用户根目录旁，保存即生效。关闭自动调用会断开全部已连接服务并拒绝新连接。类上声明 `inject: ['tools']`，因为动态挂载的 mcp-client 子插件只能经本上下文解析服务。

## 模型体验

间接：已连接服务向已准入的 Agent 作用域发布 `mcp__<serverName>__<tool>` 工具，模型可见工具列表随之变化；本包不直接构造模型输入。

#### KV 缓存影响

连接/断开改变后续轮次的可用工具列表；会话初始前缀不受影响。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- 显式连接的名称保存于 `<settingsPath>.connections.json`；Gateway 启动经注册中心查询和握手恢复，凭据仍由设置保存。修改注册中心、命名空间或端点凭据会断开已有能力，需明确重新连接。
- 新连接在创建或恢复 Agent 时挂载；断开或关闭调用立即撤销已有挂载，在下一轮诊断前重新连接。仅带服务凭据的启动握手被 HTTP 401 拒绝时，连接保持启用但未连接，待 Agent 初始化携带已验证用户主体重试；其他启动核验失败仍拒绝启动。
- 工具清单在连接握手或用户级 Agent 初始化时观测；待用户授权或从未连接的服务在详情弹窗中不显示工具。
- 注册/注销写入走 Nacos 控制台管理 API（`POST|DELETE /v3/console/ai/mcp`），使用配置的控制台账号。

<a id="dev-note"></a>
### 开发说明

注册表面拒绝 `limit > 100`（`server limit match`），控制器取一页 100 条后本地分页。fork 在端点协议缺失时发出 `null://` scheme，控制器归一化为 `http://`。wire 方法名避开 RemoteNamespaceService 保留的 `install`/`remove`。

`consoleOrigin` 不再提供绑定某台机器的默认地址。测试控制台登录或注册/注销服务前，必须通过部署 patch 或 MCP 配置显式填写；页面保存的配置优先于部署 patch。示例域名仅用于说明，不会作为连接回退地址。

端点可能在仅带服务凭据的连接检测中返回空工具清单。Agent 初始化时会对可信平台来源携带已验证用户凭据重新发现工具，实际可调用清单仍由上游用户权限决定。
