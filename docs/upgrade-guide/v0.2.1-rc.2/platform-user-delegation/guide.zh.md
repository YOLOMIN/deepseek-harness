---
kind: upgrade-guide
description: 平台Gateway业务请求必须携带用户委托凭证，控制台入口不再发放 owner 启动令牌。
---

# 平台用户委托

[English](guide.md) | 中文

## 变更

Copilot、历史、统计和方案Gateway接口要求 `X-AIOps-Delegation`。共享服务 Bearer 不代表用户身份。`/console` 在服务端核销平台一次性票据并建立 HttpOnly 非 owner 浏览器会话，不再返回 Host owner 启动令牌；缺失、无效及重复使用的票据会被拒绝。

历史从 `historyPath` 同级的 `users/<uid>.json` 加载。旧共享历史文件保留，但不自动分配给任何用户。平台浏览器会话允许查看本人历史，不授予原生诊断输入及全局管理权限。

## 迁移

1. 启用Gateway前，先部署配套的平台委托签发、身份验证、票据核销及 MCP 授权接口。
2. 平台调用方从已认证的平台登录会话取得委托凭证，并在Gateway业务请求中附加 `X-AIOps-Delegation`；不得把凭证写入模型提示、会话日志或 URL。
3. 使用平台新签发的票据访问 `/console?ticket=...`；Host 管理使用独立的管理员启动机制，不使用平台入口。
4. 保留旧历史，待管理员确认归属后再迁移，不得向每个用户复制全部共享历史。
5. 确认匿名入口及重复票据被拒绝，跳转不含 owner 令牌，用户不能读取其他人的历史或调用其平台权限之外的工具。

委托 ACP 诊断在每次子进程启动时，于部署身份叠加层之后强制追加包内 `delegation-policy.patch.yml`，安装 `@deepseek-ai/dsh-gateway/tool-policy`。进程级单调执行守卫仅允许配置中明确列出的平台 MCP 与协作工具名，并覆盖下层智能体；本机命令、文件、网络、任意 MCP 和代码执行工具在执行体运行前被拒绝。此机制不是操作系统沙箱，可信插件与进程管理员仍具有特权。平台 MCP 仍逐次校验发起用户权限。

强制叠加层将必需的 `acp` 条目替换为 `delegated-acp`，先安装执行守卫，再开放 ACP 处理器；策略配置无效时启动失败，不会继续提供无守卫的诊断。

## 浏览器身份要求

升级后须从已登录的集中运维平台重新进入 DSH。旧 owner 浏览器 Cookie 不再允许绕过平台会话；机器 API 的 Authorization 仍由既有校验器处理。智能运维控制台在加载前验证身份，验证失败后移除内容。独立侧边栏“对外 API 说明”列出Gateway对接及客户端已挂载 Remote 契约，不增加调用权限，也不提供在线执行变更的功能。

## Gateway 部署命名

Gateway 包名统一为 `@deepseek-ai/dsh-gateway`；部署配置从 `platform.patch.yml` 改名为 `gateway.patch.yml`，重启前同步更新服务启动参数。Web 和 Gateway 仍由同一个 `dsh.service` 承载，服务描述为 `DeepSeek Harness Web and AIOps Gateway`；表示接入平台的接口及身份字段不变。
