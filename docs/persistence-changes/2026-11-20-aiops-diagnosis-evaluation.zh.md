---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-20-aiops-diagnosis-evaluation

[English](2026-11-20-aiops-diagnosis-evaluation.md) | 中文

## 概述

新增人工诊断准确性评价与归档时间两类非消息会话事件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-20-aiops-diagnosis-evaluation
baseline: false
changes:
  - root: "event:aiops/diagnosis-archived"
    previous: null
    after: "5513ce34618f9757e56b8ddabe12257fed193643534a5081b115320b67946135"
    decision: same-version
  - root: "event:aiops/diagnosis-evaluation"
    previous: null
    after: "fcc31f98457f9d3821458dc61151a8bdc6e8aca878dd92e782f35488473ecce6"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

既有日志不包含这两类事件时仍可读取。当前读取器保留和回放事件，不改变模型可见消息。缺少新增事件词表的旧读取器会拒绝受影响的会话，而不是静默丢失评价状态；部署回滚需使用包含新词表的读取器。本记录不确认任何既有事件载荷或头版本的变更。

<a id="verification"></a>
## 验证

日志控制器19项测试通过，覆盖真实会话回放、冷归档写锁释放、持久化失败、重复归档及完整集合人工准确率统计。相关8个测试文件共133项通过，标准构建9个检查通过；真实平台测试会话经评价归档后，重启服务的总览数据保持一致。

<a id="dev-note"></a>
## 开发备注

无。
