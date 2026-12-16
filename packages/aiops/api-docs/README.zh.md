---
description: "DSH 对外 API 说明只读浏览器插件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-api-docs

[English](README.md) | 中文

## 使用此包

通过 `aiops.patch.yml` 挂载。“更多”菜单汇总外部平台与 DSH 的对接接口，示例从当前运行环境读取 Web 与 Gateway 地址，凭据使用占位符，不注册公开文档路由。示例使用通用 `user` 主体请求头，并标明会话与方案 ID 的 GET 来源。接口详情优先展示用途、方法和路径；认证要求按字段分组，代码标识、路径、参数、响应与示例均使用代码格式。

## 模型体验

不添加工具、提示词、Token 消耗或 KV 缓存变化。

## 已知限制与后续工作

Gateway 接口说明须与部署实现同步。尚未支持的操作明确标注 409 响应。示例使用占位符，不提供在线执行功能。
