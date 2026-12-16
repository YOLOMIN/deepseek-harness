---
description: "通用平台智能运维控制台的智能体活动日志：会话日志投影、筛选分页与 aiopsLogs 命名空间。"
kind: "package-reference"
---

# @deepseek-ai/dsh-aiops-log-controller

[English](README.md) | 中文

## 概述

为通用平台智能运维控制台挂载智能体活动日志查询。本包把控制台管理的智能体（及 A2A 内部委托目标）的已提交会话事件投影为日志行——轮次边界、已提交模型输出、中断尝试、与调用配对后的工具结果——并经 `aiopsLogs` Remote 命名空间提供可筛选的分页查询。每次查询通过一个有界并发的批量观察完成，只保留投影日志行而不复制完整会话日志；不产生会漂移的影子存储，控制台的"详情"打开所属会话的轨迹页查看。

## 目录

- [使用此包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在 Web 组合中挂载 `@deepseek-ai/dsh-aiops-log-controller`（见 `aiops.patch.yml`），与 `@deepseek-ai/dsh-aiops-agent-controller` 及会话查询服务并列。配置项包括 `maxSessions`（每次查询检查的最近会话数，默认 30）和 `innerPresetIds`（同样纳入日志视图的委托目标预设，默认 `sys-agent`/`hpc-agent`）。控制台经 `ctx.remote.aiopsLogs.query({ keyword, kind, fromMs, page, pageSize })` 查询，详情打开所属会话的轨迹页。

诊断评价经 `aiopsLogs.archive({ sessionId, rating, note? })` 提交。`accurate` / `inaccurate` 为人工准确性判断，不从轮次正常完成推断。接口拒绝运行中的会话，等待会话持久化检查点成功后才返回成功。总览遍历完整会话集合，仅统计当前已归档且留存归档事件的受管会话；历史未评价归档不伪造准确率或耗时。耗时从非继承的首次诊断轮次开始计算至记录的归档时间。恢复的会话退出统计，重新归档后再纳入。

## 模型体验

本包只读取已提交的会话日志，不构造任何模型输入，故无模型体验变化。

#### KV Cache 影响

不改变模型请求前缀。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 每次查询仍检查最近 `maxSessions` 个会话日志；批量投影消除了重复元数据列表和完整日志克隆，生成的投影存储仍待规模需要时引入。
- 知识检索（RAG）日志行在召回链路提交自己的会话事件后出现。
- 日志详情停留在所属会话的轨迹视图；本模块不重复建设完整日志浏览器。

<a id="dev-note"></a>
### 开发说明

查询输入在 Remote 边界经 zod 校验；投影只做"已提交事件 → 日志行"的纯函数映射，工具名经 tool/call 与 tool/result 的 toolCallId 配对恢复。
