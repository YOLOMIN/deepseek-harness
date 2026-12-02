# DSH 外部平台联调接口参考

## 交付范围与接入限制

本包提供 DSH Web、Gateway 和运维插件的共享运行产物，不包含模型、集中运维平台、泛云调度平台、Nacos 或 RAG 服务。本交付只对接集中运维平台；开发机上的平台地址是该平台的联调副本，不是第二个平台。每个部署实例只配置一个集中运维平台地址和一套用户身份数据。

工作区标题从“平台对接”配置中与 Gateway 上游匹配的平台名称获取；MCP 服务通过 MCP 接口管理接入。开发机上的联调副本必须保持与集中运维平台相同的接口、权限、审批和执行语义。接口处于预稳定阶段，联调时记录包 SHA256、manifest.json 和适配器版本；不要把 DSH 原生管理 API 全部视为稳定的外部业务接口。

## 总接口列表：平台前端或后端 → DSH Gateway

以下路径使用 Gateway 地址（默认端口 3081），不是 Web 地址（默认 3080）。除 /health 和 OPTIONS 外，平台调用均使用 Authorization: Bearer <网关入站 Token>。chat 在 body 携带 user；其他接口使用 X-SCMMS-User。平台浏览器只调用自身已登录的后端，由后端附加服务凭据和当前用户主体，浏览器不得持有服务 Token。当前部署只面向集中运维平台；浏览器会话和服务端凭据分别用于页面登录与平台侧调用，不代表两个平台。

| 方法 | 路径 | 输入 | 用途与限制 |
| --- | --- | --- | --- |
| GET | /health | 无 | 探测上游健康；成功 200，失败 502；不代表模型及诊断可用 |
| POST | /api/aiops/browser-session | X-SCMMS-User；JSON tab? | 返回 data.url；该 Web 跳转链接仅可使用一次，60 秒有效 |
| POST | /api/aiops/chat | message, user, sessionId?, sandboxMode? | 集中运维调用必须带 user；SSE 诊断 |
| POST | /api/aiops/permission | requestId, allow:boolean | ACP 工具许可回复；不是方案审批；原生诊断不使用此入口 |
| POST | /api/aiops/cancel | sessionId | 取消自己的诊断 |
| GET | /api/aiops/sessions | 无 | 当前用户历史会话 |
| GET | /api/aiops/overview | 无 | 当前用户真实统计及最近 10 条诊断 |
| GET | /api/aiops/session | query: id | 会话详情与诊断报告数据 |
| DELETE | /api/aiops/session | query: id | 删除 ACP 历史；原生会话返回 409，尚不开放删除 |
| GET | /api/aiops/mode | 无 | 返回 sandboxMode；原生 mutable=false |
| POST | /api/aiops/mode | sandboxMode | ACP 策略；原生不允许切换固定策略，冲突 409 |
| POST | /api/aiops/solutions/{id}/approve | reason? | 平台复核权限并批准/下发；禁止自动重试 |
| POST | /api/aiops/solutions/{id}/reject | reason? | 驳回方案；禁止自动重试 |
| GET | /api/aiops/solutions/{id}/executions | 无 | 平台实际执行记录；不是模型生成的成功描述 |

JSON 接口通常返回 {status:0,msg:"",data:...}，失败 status 非 0。身份无效 HTTP 401；归属拒绝可能为 403，策略冲突为 409。部分代理或异常返回 HTTP 200 但 status 非 0，客户端必须同时检查 HTTP 与业务状态。请求体最多 64 KiB。方案代理 id 接受 8–64 位字母、数字或连字符。

## 总接口列表：DSH 浏览器 → Web

| 方法 | 路径 | 输入 | 返回 |
| --- | --- | --- | --- |
| POST | /platform-auth/identity | 空对象 | {result:{ok:true,value:{name,role,providerId}}} |
| POST | /platform-auth/logout | 空对象 | {result:{ok:true,value:null}} |
| POST | /platform-auth/diagnosis | sessionId, action, solutionId?, reason? | {result:{ok:true,value:...}} 或 result.ok=false |

以下接口位于 Web（默认 3080），不是 Gateway（3081）。使用 dsh_platform_session Cookie 和 credentials:include；Origin 必须匹配 DSH_CONSOLE_ORIGIN，拒绝 cross-site 请求。浏览器 Web 与 Gateway 必须使用同一主机名，因为 Cookie 不跨主机。HTTPS 反向代理必须同时代理 Gateway，不能让 HTTPS 页面访问 HTTP Gateway。action 为 list/detail/executions/approve/reject；除 list 外必须传当前会话关联的 solutionId。禁止用其他会话方案 ID 审批。Cookie 为 HttpOnly、SameSite=Lax，HTTPS 时 Secure；浏览器绝对有效期取 gatewayUserIdleTimeoutMs（默认 8 小时），平台可更早撤销底层身份。客户端每 5 秒复核身份；后端在身份接口及 RPC 调用时重新核验，拒绝无效身份。重启会清除内存登录态，需重新从平台进入。

## 入站网关令牌

配置 `DSH_GATEWAY_AUTH_TOKENS`（逗号分隔）后，`/api/aiops/*` 接受 `Authorization: Bearer <网关令牌>`。缺失或错误返回 HTTP 401、`WWW-Authenticate: Bearer` 和 `{status:-1,msg:"unauthorized"}`。令牌只证明调用方可访问 Gateway，不代表平台用户；chat 的 `user` 必须单独传递。配置不能为空，不存在匿名或旧委托模式的回退。

## 总接口列表：Gateway → 接入平台（平台团队负责实现）

| 方法 | 平台路径 | 鉴权及输入 | 成功响应 / 责任 |
| --- | --- | --- | --- |
| GET | /api/aiops/health | 无 | HTTP 2xx；供 Gateway 探测 |
| GET | /api/aiops/identity | Bearer 服务凭据 + X-SCMMS-User | {status:0,data:{uid:正安全整数,username:string,role:number,manageConsole:boolean}}；严格 true 才授予管理功能 |
| POST | /api/aiops/solutions | Bearer 服务凭据 + X-SCMMS-User；方案 JSON | {status:0,data:{id:string,page?:string}}；持久化待审批方案 |
| GET | /api/aiops/solutions/{id} | 两种凭据 | {status:0,data:方案详情}；校验用户及方案归属 |
| POST | /api/aiops/solutions/{id}/approve | 两种凭据；JSON reason? | {status:0,data:平台结果}；鉴权、审批、下发去重及审计由平台负责 |
| POST | /api/aiops/solutions/{id}/reject | 两种凭据；JSON reason? | {status:0,data:平台结果}；鉴权并拒绝方案 |
| GET | /api/aiops/solutions/{id}/executions | 两种凭据 | {status:0,data:实际执行记录}；包含执行状态和输出供前端展示 |
| MCP HTTP | /mcp | Bearer 服务凭据 + X-SCMMS-User | MCP 初始化、工具发现和调用；平台逐工具检查用户资源权限 |

healthPath、solutionsPath、identityPath 可在 gateway.patch.yml 配置；identityPath 默认为 /api/aiops/identity。当前平台适配器使用随机、不透明的用户授权标识，由平台检查登录状态、账户状态及实时权限，并非密码学加密的用户载荷。uid 在平台内必须稳定且不可复用；manageConsole 必须按真实权限返回，不能仅凭用户名放行。当前集中运维后端适配器使用平台 MCP 服务凭据访问 Gateway，因此该实例的网关入站 Token 配置需接受同一凭据；凭据只在服务器配置，不随交付包提供。

方案提交内容为 {title,question,plan,tools:[{node,cmd,reason?}],source:"dsh-copilot",sessionId}。可执行动作从方案的 JSON 围栏中提取，最多 20 项；没有可执行动作的普通回答不自动推送方案。平台方案详情及执行记录 data 由平台定义，适配器需与实际前端渲染字段对齐，不存在通用的执行成功保证。批准响应不等于执行完成；网络中断后的下发结果未知时，先查询方案和执行记录，不要重复批准。

## DSH → 平台 MCP 工具

可用工具由 MCP 接口管理中启用的服务及平台用户权限决定，例如 node-list、metric-query、alarm-list、node-cmd-exec、solution-status；完整工具名以实际服务名为前缀。工具参数以平台 tools/list 返回的 inputSchema 为准，不以本文编造的通用参数代替。服务凭据留在服务器，用户委托沿子智能体及工具调用传递；平台对每次调用检查凭据有效性、资源范围、角色及操作权限。审计管理员和受限账户不得因共享 MCP 服务凭据获取管理员能力。node-cmd-exec 的方案应经过平台审批，不允许直接绕过审批执行。

## 诊断 SSE 与调用示例

使用 fetch 流读取或 curl -N；不要用不能设置自定义鉴权头的原生 EventSource。反向代理关闭响应缓冲并设置足够的流式超时。事件为 session({sessionId})、delta({kind:"text"|"thinking",text})、tool({phase:"call"|"result",name,callId,isError?})、final({text})、solution({pushed,id?,actions?,reason?})、status({cancelled?,message?})、error({message})。ACP 链路另有 permission 交互；普通工具调用不等于方案已批准。final 后仍可能出现 solution 事件，必须读到流结束；断流不能视为成功。

```sh
# 仅在受控终端设置临时用户委托凭据，不写入脚本、日志或工单。
export GATEWAY_ORIGIN=http://dsh.example.test:3081
export GW_TOKEN="<网关入站令牌>"
export USER_SUBJECT="su_<密封用户主体>"
curl -fsS "$GATEWAY_ORIGIN/health"
curl -sS "$GATEWAY_ORIGIN/api/aiops/overview" -H "Authorization: Bearer $GW_TOKEN" -H "X-SCMMS-User: $USER_SUBJECT"
curl -N "$GATEWAY_ORIGIN/api/aiops/chat" \
  -H "Authorization: Bearer $GW_TOKEN" -H 'Content-Type: application/json' \
  --data '{"message":"请只读检查指定测试节点的告警，不执行变更","user":"'"$USER_SUBJECT"'"}'
unset GW_TOKEN USER_SUBJECT
```

## 联调验收与故障定位

1. 按 README.zh.md 安装、配置并执行 bin/check-config；它只检查静态配置及本地目录，不验证网络或真实凭据。完整运维插件配置要求注册中心和 RAG 参数，不能留空后认为相关管理功能可用；Nacos 管理写操作另需有效控制台凭据。
2. 检查 /health，匿名 Web 首页、/api-docs 和 /platform-setup 可访问，私有会话及配置数据返回 401；先由部署管理员打开 /platform-setup，使用本次启动认证链接中的 token 认证，并配置与 DSH_PLATFORM_ORIGIN 同源的平台登录接口。平台正常登录后由后端调用 /api/aiops/browser-session，从返回的 data.url 进入，确认 URL 不残留长期凭据。管理账户和只读账户分别确认管理功能授权。
3. 使用两个受限用户分别创建诊断，确认历史隔离、资源过滤、注销后失效；不要只测试管理员账户。只读查询验证工具真实返回，再在授权测试节点验证方案生成、人工审批、下发、执行回传和故障复查。
4. 模拟过期委托、无管理权限、上游不可达、模型失败及重复审批。记录发生时间、脱敏请求/响应、sessionId、solutionId、包校验值及服务日志；不得记录密码、Token 或单次登录链接。
5. /health 502 检查平台健康地址及网络；401 检查用户委托与平台 identity；管理页无权限检查 manageConsole；加载失败检查注册中心/RAG配置及服务日志；有方案无回执检查平台 solutions/executions 与用户权限。公共 API 说明位于 Web“更多 → 对外 API 说明”。

包验证覆盖独立启动、健康探测和未登录拒绝，不等同于目标环境真实模型及审批执行闭环验收。实际业务验收必须由接入团队在授权测试资源上完成。
