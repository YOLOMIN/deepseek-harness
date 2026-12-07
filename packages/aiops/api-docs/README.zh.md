---
description: "DSH 对外 API 说明只读浏览器插件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-api-docs

[English](README.md) | 中文

## 使用此包

通过 `aiops.patch.yml` 挂载。“更多”菜单和公开 `/api-docs` 页面只列集中运维平台与 DSH 之间的对接接口，不包含本地账户管理、文档自描述或 DSH 原生 Remote 方法。示例从当前运行环境读取 Web 与 Gateway 地址，凭据使用占位符。`/api-docs/catalog` 无需登录，不调用业务接口或授予权限。公开页面沿用 DSH 中性色风格，支持窄屏和键盘焦点。

## 模型体验

不添加工具、提示词、Token 消耗或 KV 缓存变化。

## 已知限制与后续工作

Gateway 接口说明须与部署实现同步。尚未支持的操作明确标注 409 响应。示例使用占位符，不提供在线执行功能。
