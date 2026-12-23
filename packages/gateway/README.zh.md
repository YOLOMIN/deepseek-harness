---
description: "通过 Bearer 鉴权对接外部平台，提供诊断、历史、审批转发与健康检查的 Gateway。"
kind: "package-reference"
---

# @deepseek-ai/dsh-gateway

[English](README.md) | 中文

## 概述

外部平台的 HTTP 接入边界。Gateway 认证服务调用方，为用户建立非 owner Peer，并分发诊断、历史、统计、权限答复、取消和审批转发。浏览器认证、会话协议适配和原生审批投影分别位于 `src/browser-auth/`、`src/session-adapter/`、`src/approval-integration/`，诊断业务规则归智能体控制器，管理增删改查仍归属各 AIOps 控制器。

## 使用此包

通过部署 patch 挂载到隔离的 WebServer，配置 `platformOrigin`、`gatewayAuthTokens`、工作区和历史路径以及上游服务凭据。凭据保存在部署配置中，不得进入浏览器代码或会话记录。

`GET /health` 无需认证，只报告 Gateway 进程健康，不访问或暴露上游平台状态。私有接口要求平台专属的 `Authorization: Bearer <gateway-token>`，并在 JSON 或通用 `user` 请求头中提供明文平台账户。只有旧版 `permission` 代理可以在 `requestId` 唯一对应一个待审批所属用户时省略账户，Gateway 会按原生 uid 对轮换凭据去重并重新校验该用户。浏览器、审批 API 和旧版权限答复共用同一个审批结算操作，重复提交相同决定具有幂等性，不会重复执行工具。Gateway 通过当前平台的 MCP 端点核验账户，MCP 上游执行当前用户的权限检查。

`/api/aiops/` 下的私有接口包括 `chat`、`permission`、`cancel`、`sessions`、`overview`、`session`、`mode`，以及 `approvals`、`approvals/:id/approve`、`approvals/:id/reject`、`approvals/:id/executions`。chat 使用 SSE。`title` 事件携带原生 `sessionId` 和最新落盘的 `session/title`。provider/user 标题产生后立即发送；本轮结束仍无标题时，Gateway 最多等待 `titleFallbackTimeoutMs`（默认 15000 毫秒），再以规范化首条用户消息兜底。相同标题去重，连接断开会取消等待。历史读取优先采用最新落盘标题，没有标题时使用同一兜底规则。原生 `approval/asked` 事件生成平台已有的 `permission` 审批卡；权限答复和审批 API 按工具 `callId` 完成同一个原生审批请求。平台必须根据转发的服务凭据与主体，对 MCP 操作执行发起用户的权限检查。

诊断统一使用 DSH 原生会话。创建仅限配置的工作区，prompt、cancel、page、follow 和 projections 必须属于当前用户；不授予 owner 权限。旧 ACP 历史仅供读取，不再执行或续聊，继续诊断时需新建原生会话。原生审批历史从会话事件投影，归属存储位于 `historyPath` 同级；审批投影和历史列表跳过已不存在的历史会话，其他会话读取异常仍明确返回。

`gatewayUserIdleTimeoutMs` 默认为八小时。活动 HTTP 请求（包括 SSE 轮次）保留用户池，全部请求结束后才开始空闲计时。空闲回收及插件卸载释放用户资源；卸载移除授权策略。这是资源保留策略，不是平台登录续期策略。原生执行会重新校验当前 HTTP 或浏览器 Peer 关联的凭据，不能使用同一数字 uid 下其他登录的凭据。

组合平台对接设置时，Gateway 通过平台专属入站 Token 识别调用方，并使用该连接配置的工作区。设置保存后运行时更新注册表，保留工作区身份和历史；未知、冲突或停用的凭据会被拒绝，不能由客户端自报名称选择平台。

## 模型体验

原生运行时提供运维身份。MCP 能力统一取自 MCP 管理，受管理模块的实时执行守卫和上游用户授权约束。

### KV 缓存影响

Gateway 不增加提示词前缀。运维运行时决定模型可见指令及缓存影响。凭据仅放入传输请求头，不进入模型上下文。

## 已知限制与后续工作

- 旧 `/console` 入口改为仅由平台后端调用的 `POST /api/aiops/browser-session`。平台后端提交 Gateway Bearer 凭据和明文用户账户，取得一次性 `/platform-entry` URL 后供浏览器打开。运维运行时在主 Web 监听器管理 HttpOnly 浏览器会话和 `/platform-auth/*`，不向浏览器提供服务令牌。
- 配置 `browserTarget` 开启浏览器桥接。平台 MCP 使用当前连接的服务凭据和明文 `user` 校验账户、登录状态及实时权限。构建和测试替身不能证明部署兼容性。
- 原生会话暂不支持删除；执行档位由服务端固定。
- 测试或健康检查通过不代表登录、诊断、审批、执行回传及故障闭环验收通过，上线前必须完成这些场景。

## 源码与交付

源码位于 `packages/gateway`。生成的 `lib`、依赖、缓存、staging 和离线归档不属于源码。Gateway 构建包含内部诊断运行时，离线依赖闭包不再需要单独的诊断运行时包。新交付必须重新生成源码快照；复用旧 workspace 不会同步源码改动。

## 接入平台配置

每个 Gateway 进程维护可信平台连接的运行时注册表。每个连接独立保存平台地址、MCP 与入站凭据、工作区标题、准入账户、Agent 预设和管理验证账户；保存设置只更新当前连接，无需重启。管理验证账户默认为 `agentadm`，仅用于启动恢复和后台能力发现。控制台主动操作通过 Gateway 的平台身份映射解析当前 Remote Peer，并使用该用户的平台凭据；交互 Agent 同样转发当前用户的明文账户。Gateway 必须组合 MCP 管理控制器，由管理员注册并连接端点。nativeAllowedTools 用于非 MCP 的协作工具，不能通过把 MCP 名称加入该列表绕过管理权限。用户账户只转发给当前平台来源，连接在下一次创建或恢复 Agent 时挂载。

所有私有请求均须携带平台专属入站 Bearer Token。聊天及其他用户发起接口还须携带明文 `user`；历史 GET 和取消可依据当前平台持久化的会话所有者恢复账户，审批继续按唯一 `requestId` 找回所有者。恢复出的账户仍会通过 MCP 重新验证，未知或跨平台归属一律拒绝。原生历史详情在顶层返回 `status`、`sessionId`、`title`、`header`、`live`、`resumable`、有序 `messages`、`eventCount` 和 `continueHint`。为兼容 SCMMS，`live` 默认返回 `true`。消息使用 `user`、`assistant`、`tool_call` 和 `tool_result` 角色并保留原始事件序号和时间；助手思考、工具参数与结果仅向已授权的会话所属用户开放。续聊提示携带已验证的明文账户。`includeEvents=1` 时附带裁剪后的 `final`/`tool`/`status` 事件，不包含运行时上下文。Legacy 历史保留原有响应。Gateway 使用当前平台的 MCP Bearer Token 和同一 `user` 调用其 `/mcp`；不调用身份回调、不使用解密密钥或主体哈希。`ExternalUserIds` 在 `historyPath` 同级持久化 `平台ID:账户名` 对应的稳定 uid。旧的无平台前缀映射仅迁移到 SCMMS，不会继承给其他平台。`consoleAdminUsers` 仍用于在平台未下发权限时明确控制台管理账户。

`localPlatformUsers` 显式配置 DSH 本地用户名到集中运维登录名的映射。原生浏览器执行根据该认证映射取得委托账户，并复用该平台账户对应的稳定 uid，因此集中运维与 DSH 本地创建的会话可以由同一账号继续。映射本地 uid 及其历史 `dsh-local:*` uid 持有的持久化会话通过同一本地委托恢复，不要求外部平台登录；未映射的外部归属会话仍执行严格的委托校验。受管 `run_script` 调用必须先通过 DSH 原生审批才能进入 MCP 执行；只读查询不创建审批请求。API、浏览器和平台权限卡的审批决定会完成同一个原生审批请求并产生唯一的审计结果。

每个平台的工作区仅在身份验证成功后的交互中创建或复用，标题取自该连接的 `workspaceName`；后续有效交互同步名称变更，保留原历史位置。凭据缺失、冲突或平台停用时拒绝交互。DSH 浏览器会话只能选择当前平台允许且运维智能体注册表已登记的预设，并继续执行用户委托的 MCP 和工具权限限制。

`src/browser-auth/platform-browser-session.ts` 负责浏览器身份交换。`src/session-adapter/` 负责聊天请求接入、输出监听、SSE 事件及历史投影。`src/approval-integration/` 为外部 API 投影原生审批与工具事件；这些内部模块不是独立运行引擎。原生智能体初始化、执行守卫、提示词和会话归属属于智能体控制器，控制台展示和管理操作定义属于控制台模块。会话格式、归属文件路径及 HTTP 协议保持不变，MCP 管理仍为独立控制器。

## 编码规范

Gateway 的 TypeScript 执行公司 JavaScript 规范：两空格缩进、单引号、语句分号、控制语句使用花括号、代码行宽不超过 100 列。多步骤业务处理采用语义明确的具名函数；需要词法 this 或上下文类型的简短框架回调可以保留箭头函数。现有模块文件名沿用仓库约定。Gateway 专属 Oxlint 规则及可执行契约测试落实这些要求，不改变其他包的风格。

`pnpm exec tsx scripts/run-oxlint.ts packages/gateway scripts/oxlint-contract.spec.ts`

## 职责与首次接入

Gateway 仅负责外部鉴权、平台凭据转发、HTTP/SSE 适配、原生审批 API 适配和浏览器票据传输。诊断提示词、委托执行和原生会话归属由智能体管理模块 diagnosis 入口持有；公开控制台页面与管理操作清单归控制台 access 入口，不在 Gateway 实现管理 CRUD 或页面渲染。

匿名访问展示 DSH 原生界面，不授予 API 或会话访问权。平台对接配置可独立进入，智能运维能力仍须通过平台身份认证。
