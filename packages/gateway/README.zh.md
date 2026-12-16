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

`GET /health` 无需认证，只报告 Gateway 进程健康，不访问或暴露上游平台状态。私有接口要求 `Authorization: Bearer <gateway-token>` 和外部用户主体：chat 读取 JSON `user`，其他接口接受通用 `user` 请求头或 POST JSON `user`；既有 `X-SCMMS-User` 请求头继续兼容。只有旧版 `permission` 代理可以在 `requestId` 唯一对应一个待审批所属用户时省略主体，Gateway 会按原生 uid 对轮换主体去重并重新校验该用户。浏览器、审批 API 和旧版权限答复共用同一个审批结算操作，重复提交相同决定具有幂等性，不会重复执行工具。服务调用方负责认证并密封主体。Gateway 通过平台身份回调核验不透明主体，MCP 上游执行当前用户的权限检查。

`/api/aiops/` 下的私有接口包括 `chat`、`permission`、`cancel`、`sessions`、`overview`、`session`、`mode`，以及 `approvals`、`approvals/:id/approve`、`approvals/:id/reject`、`approvals/:id/executions`。chat 使用 SSE。原生 `approval/asked` 事件生成平台已有的 `permission` 审批卡；权限答复和审批 API 按工具 `callId` 完成同一个原生审批请求。平台必须根据转发的服务凭据与主体，对 MCP 操作执行发起用户的权限检查。

诊断统一使用 DSH 原生会话。创建仅限配置的工作区，prompt、cancel、page、follow 和 projections 必须属于当前用户；不授予 owner 权限。旧 ACP 历史仅供读取，不再执行或续聊，继续诊断时需新建原生会话。原生审批历史从会话事件投影，归属存储位于 `historyPath` 同级；审批投影跳过已不存在的历史会话，其他会话读取异常仍明确返回。

`gatewayUserIdleTimeoutMs` 默认为八小时。活动 HTTP 请求（包括 SSE 轮次）保留用户池，全部请求结束后才开始空闲计时。空闲回收及插件卸载释放用户资源；卸载移除授权策略。这是资源保留策略，不是平台登录续期策略。原生执行会重新校验当前 HTTP 或浏览器 Peer 关联的凭据，不能使用同一数字 uid 下其他登录的凭据。

组合平台对接设置时，Gateway 将可信 `platformOrigin` 与设置中的登录端点精确匹配，使用对应平台名称作为工作区标题。名称变更后在下一次认证交互同步，保留工作区身份和历史。未匹配或匹配多个平台时拒绝，不能由客户端自报名称选择平台。不同平台实例仍需隔离工作区和历史路径。

## 模型体验

原生运行时提供运维身份。MCP 能力统一取自 MCP 管理，受管理模块的实时执行守卫和上游用户授权约束。

### KV 缓存影响

Gateway 不增加提示词前缀。运维运行时决定模型可见指令及缓存影响。凭据仅放入传输请求头，不进入模型上下文。

## 已知限制与后续工作

- 旧 `/console` 入口改为仅由平台后端调用的 `POST /api/aiops/browser-session`。平台后端提交 Gateway Bearer 凭据和不透明用户主体，取得一次性 `/platform-entry` URL 后供浏览器打开。运维运行时在主 Web 监听器管理 HttpOnly 浏览器会话和 `/platform-auth/*`，不向浏览器提供服务令牌。
- 配置 `identityPath` 后，使用服务凭据和 `X-SCMMS-User` 向平台核验主体，根据返回的 uid、username、role、manageConsole 准入；配置 `browserTarget` 开启浏览器桥接。SCMMS 提供会话认证的后端代理，回调时校验不透明授权、原登录会话、账户状态和实时权限。构建和测试替身不能证明部署兼容性。
- 原生会话暂不支持删除；执行档位由服务端固定。
- 测试或健康检查通过不代表登录、诊断、审批、执行回传及故障闭环验收通过，上线前必须完成这些场景。

## 源码与交付

源码位于 `packages/gateway`。生成的 `lib`、依赖、缓存、staging 和离线归档不属于源码。Gateway 构建包含内部诊断运行时，离线依赖闭包不再需要单独的诊断运行时包。新交付必须重新生成源码快照；复用旧 workspace 不会同步源码改动。

## 接入平台配置

每个 Gateway 实例绑定一套可信平台配置。workspaceName 默认“平台运维”。Gateway 必须组合 MCP 管理控制器，由管理员在管理界面注册并连接端点，不再配置 Gateway 专属的 MCP 地址、服务名或 ACP patch。nativeAllowedTools 用于非 MCP 的协作工具，不能通过把 MCP 名称加入该列表绕过管理权限。用户凭据仅转发给与可信平台来源匹配的端点。新连接在下一次创建或恢复 Agent 时挂载；断开会立即撤销已有挂载。

identityPath 默认 /api/aiops/identity 且不能为空；所有私有请求均须通过平台回调取得有效数字 uid，不再通过特殊用户名或主体哈希分配身份。历史和归属仍属于当前实例；不同平台须使用独立的实例、配置、工作区和历史路径，并未实现单实例的多平台动态路由。现有部署保留原 MCP 名称以兼容工具引用；工作区标题跟随匹配的平台配置更新，不改变历史归属位置。

`identityMode` 决定主体校验方式：默认 `endpoint` 使用上述平台身份回调；`mcp` 用于只提供 `/mcp` 与 `/api/aiops/health` 的平台。该模式下，Gateway 先用 `userSubjectKey`（平台 `mcp_user_subject_key`）解密密封主体得到登录名，再以平台服务凭据和同一主体向 `platformMcpPath`（默认 `/mcp`）发起 JSON-RPC `initialize`，确认账户当前有效。登录名到 uid 的映射持久化在 `historyPath` 同目录的 `external-user-ids.json`，主体轮换不影响历史与归属。平台不提供角色查询，`role` 固定为 0；`manageConsole` 不再由平台下发，改为 `consoleAdminUsers` 中列出的登录名获得控制台管理权限。

`localPlatformUsers` 显式配置 DSH 本地用户名到集中运维登录名的映射。原生浏览器执行根据该认证映射取得委托主体，并复用该平台登录名对应的稳定正整数 uid，因此集中运维与 DSH 本地创建的会话可以由同一账号继续。映射本地 uid 及其历史 `dsh-local:*` uid 持有的持久化会话通过同一本地委托恢复，不要求外部平台登录；未映射的外部归属会话仍执行严格的委托校验。受管 `run_script` 调用必须先通过 DSH 原生审批才能进入 MCP 执行；只读查询不创建审批请求。API、浏览器和平台权限卡的审批决定会完成同一个原生审批请求并产生唯一的审计结果。

仅在平台身份校验成功后的首次交互创建或复用工作区。工作区名称取自“平台对接”持久化配置中登录地址来源与当前实例 platformOrigin 一致的条目；后续有效交互同步名称变更，保留原历史位置。配置来源缺失或冲突时拒绝交互，不静默归入其他平台。DSH 浏览器会话只允许选择运维智能体注册表中的预设，并继续执行用户委托的 MCP 和工具权限限制。

`src/browser-auth/platform-browser-session.ts` 负责浏览器身份交换。`src/session-adapter/` 负责聊天请求接入、输出监听、SSE 事件及历史投影。`src/approval-integration/` 为外部 API 投影原生审批与工具事件；这些内部模块不是独立运行引擎。原生智能体初始化、执行守卫、提示词和会话归属属于智能体控制器，控制台展示和管理操作定义属于控制台模块。会话格式、归属文件路径及 HTTP 协议保持不变，MCP 管理仍为独立控制器。

## 编码规范

Gateway 的 TypeScript 执行公司 JavaScript 规范：两空格缩进、单引号、语句分号、控制语句使用花括号、代码行宽不超过 100 列。多步骤业务处理采用语义明确的具名函数；需要词法 this 或上下文类型的简短框架回调可以保留箭头函数。现有模块文件名沿用仓库约定。Gateway 专属 Oxlint 规则及可执行契约测试落实这些要求，不改变其他包的风格。

`pnpm exec tsx scripts/run-oxlint.ts packages/gateway scripts/oxlint-contract.spec.ts`

## 职责与首次接入

Gateway 仅负责外部鉴权、平台凭据转发、HTTP/SSE 适配、原生审批 API 适配和浏览器票据传输。诊断提示词、委托执行和原生会话归属由智能体管理模块 diagnosis 入口持有；公开控制台页面与管理操作清单归控制台 access 入口，不在 Gateway 实现管理 CRUD 或页面渲染。

匿名访问展示 DSH 原生界面，不授予 API 或会话访问权。平台对接配置可独立进入，智能运维能力仍须通过平台身份认证。
