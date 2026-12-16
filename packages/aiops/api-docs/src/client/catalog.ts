/** One authentication fact shown beside its code value, when applicable. */
export interface AuthenticationRequirement {
  readonly label: string
  readonly code?: string
  readonly description?: string
}

/** API reference projected without invoking business methods. */
export interface Entry {
  readonly id: string
  readonly group: 'gateway'
  readonly method: string
  readonly path: string
  readonly purpose: string
  readonly auth: readonly AuthenticationRequirement[]
  readonly parameters: unknown
  readonly response: unknown
  readonly example: string
  readonly notes: string
}

type EntryRow = readonly [
  method: string,
  path: string,
  purpose: string,
  parameters: unknown,
  response: unknown,
  auth: readonly AuthenticationRequirement[],
  notes: string,
]

/** Platform endpoint descriptions use runtime addresses and credential placeholders only. */
export function gatewayEntries(origin:string,webOrigin:string):Entry[] {
  const serviceCredential = { label:'服务凭证', code:'Authorization: Bearer <GATEWAY_TOKEN>' } as const
  const subjectHeader = { label:'用户参数', code:'user: <USER_SUBJECT>', description:'使用通用 HTTP 请求头传递接入平台签发的密封主体。' } as const
  const chatSubject = { label:'用户参数', code:'user: <USER_SUBJECT>', description:'位于 JSON 请求体，仅诊断对话接口使用。' } as const
  const subjectIssuer = { label:'主体签发', description:'由接入平台完成用户认证并签发密封主体，不能填写用户名替代。' } as const
  const delegation = [serviceCredential, subjectHeader, subjectIssuer]
  const permissionDelegation = [serviceCredential, { label:'用户参数', code:'user: <USER_SUBJECT>（可选）', description:'旧代理可省略；此时通过唯一待审批 callId 按原生 uid 找回所属用户并重新校验，轮换主体不会形成多个候选。' }, subjectIssuer]
  const chatDelegation = [serviceCredential, chatSubject, subjectIssuer]
  const publicHealth = [{ label:'访问要求', description:'无需调用凭证，仅检查 Gateway 自身状态。' }]
  const ticketAuthentication = [{ label:'入口票据', code:'ticket: <ONE_TIME_TICKET>', description:'使用接入平台签发的有效单次票据。' }]
  const normal = `{
  "status": 0,
  "msg": "",
  "data": ...
}`
  const rows: EntryRow[] = [
    ['GET','/health','Gateway 健康检查',{},`{
  "ok": true,
  "gateway": "gateway"
}`,publicHealth,'仅报告 Gateway 进程健康，不探测或暴露外部平台状态。'],
    ['POST','/api/aiops/browser-session','签发浏览器单次入口',{ tab:'可选目标页签，如 agents、skills、mcp、sessions' },`{
  "status": 0,
  "data": { "url": "<一次性入口URL>" }
}`,delegation,'仅供平台服务端调用；`tab` 为可选目标页签。返回主 Web 服务的 `/platform-entry` URL，一分钟有效、单次兑换。'],
    ['GET','/platform-entry','兑换单次入口并进入 DSH',{ ticket:'由 browser-session 返回的随机票据' },`HTTP 302
Set-Cookie: dsh_platform_session=<会话凭证>; HttpOnly`,ticketAuthentication,'位于主 Web 服务。`ticket` 由 `POST /api/aiops/browser-session` 返回的 URL 携带，不提供凭证清单查询；旧 `/console` 已移除。'],
    ['POST','/api/aiops/chat','诊断对话（SSE）',{ message:'string，必填',user:'外部模式必填的密封主体',sessionId:'string，可选，仅限当前用户拥有的会话',sandboxMode:'可选；当前固定 read-only，传其他值返回 409' },`text/event-stream
event: <事件名>
data: <JSON>`,chatDelegation,'已有 `sessionId` 可通过 `GET /api/aiops/sessions` 获取；新诊断可不传。原生诊断固定 `read-only`，模式不一致返回 `409`。等待审批时发送 `permission` 事件，`requestId` 为原生工具调用 `callId`。'],
    ['POST','/api/aiops/permission','集中运维审批卡应答（兼容）',{ requestId:'原生工具调用 callId',allow:'true 允许一次；false 拒绝' },normal,permissionDelegation,'供集中运维现有权限申请卡使用，与 `POST /api/aiops/approvals/{id}/approve`、`reject` 完成同一个 DSH 原生审批，不会自动放行命令。'],
    ['POST','/api/aiops/cancel','取消诊断',{ sessionId:'string' },normal,delegation,'仅允许取消自己的诊断；`sessionId` 可通过 `GET /api/aiops/sessions` 获取。'],
    ['GET','/api/aiops/sessions','当前用户诊断历史',{},normal,delegation,'不返回其他用户会话；返回的 `id` 可作为诊断详情和取消接口的 `sessionId`。'],
    ['GET','/api/aiops/overview','诊断统计',{},`{
  "status": 0,
  "data": {
    "monthlySessions": 0,
    "totalSessions": 0,
    "activeSessions": 0,
    "averageDurationMs": 0,
    "recent": []
  }
}`,delegation,'真实记录统计；`recent` 最多返回 `10` 条。'],
    ['GET','/api/aiops/session','诊断详情',{ id:'查询参数，会话 ID' },normal,delegation,'校验会话归属；`id` 可通过 `GET /api/aiops/sessions` 获取。'],
    ['GET','/api/aiops/approvals','原生审批清单',{},`{
  "status": 0,
  "data": [{
    "id": "<APPROVAL_CALL_ID>",
    "sessionId": "<SESSION_ID>",
    "toolName": "mcp__ks-scmms-ops__run_script",
    "status": "pending",
    "createdAt": 0,
    "updatedAt": 0,
    "call": {
      "name": "mcp__ks-scmms-ops__run_script",
      "arguments": { "asset_id": 1, "script": "true" }
    }
  }]
}`,delegation,'返回当前用户在 DSH 会话中的原生工具审批记录；`id` 是工具调用的 `callId`，可用于详情、审批、驳回和执行结果接口。'],
    ['GET','/api/aiops/approvals/{id}','原生审批详情',{ id:'路径参数，工具调用 callId' },normal,delegation,'返回 DSH 会话事件中的原生审批及工具调用信息；`id` 可通过 `GET /api/aiops/approvals` 获取。'],
    ['POST','/api/aiops/approvals/{id}/approve','批准原生审批请求',{ id:'路径参数，工具调用 callId',reason:'可选审批说明' },normal,delegation,'与 DSH 页面原生“允许一次”使用同一审批决定；批准后继续等待中的工具调用，并同步关闭页面审批卡。`id` 可通过 `GET /api/aiops/approvals` 获取。'],
    ['POST','/api/aiops/approvals/{id}/reject','驳回原生审批请求',{ id:'路径参数，工具调用 callId',reason:'可选驳回原因' },normal,delegation,'与 DSH 页面原生“拒绝”使用同一审批决定；驳回后取消等待中的工具调用，并同步关闭页面审批卡，不执行节点脚本。'],
    ['GET','/api/aiops/approvals/{id}/executions','读取工具执行结果',{ id:'路径参数，工具调用 callId' },normal,delegation,'返回该原生工具调用的实际状态、输出和退出码；查询类 MCP 不经过审批，本接口只读取已有会话事件。'],
  ]
  return rows.map(([method,path,purpose,parameters,response,auth,notes])=> {
    const privateGateway = path.startsWith('/api/aiops/')
    const base = path === '/platform-entry' ? webOrigin : origin
    const headers = privateGateway ? " -H 'Authorization: Bearer <GATEWAY_TOKEN>'" + (path === '/api/aiops/chat' ? '' : " -H 'user: <USER_SUBJECT>'") : ''
    const payload = path === '/api/aiops/chat' ? JSON.stringify({ user:'<USER_SUBJECT>',message:'请诊断故障' })
      : path === '/api/aiops/browser-session' ? JSON.stringify({ tab:'mcp' })
        : path === '/api/aiops/cancel' ? JSON.stringify({ sessionId:'<SESSION_ID>' })
          : path === '/api/aiops/permission' ? JSON.stringify({ requestId:'<APPROVAL_CALL_ID>',allow:true })
            : path.endsWith('/approve') ? JSON.stringify({ reason:'确认执行' })
              : path.endsWith('/reject') ? JSON.stringify({ reason:'暂不执行' }) : '{}'
    const query = path === '/api/aiops/session' ? '?id=<SESSION_ID>'
      : path === '/platform-entry' ? '?ticket=<ONE_TIME_TICKET>' : ''
    const examplePath = path.replace('{id}','<APPROVAL_CALL_ID>') + query
    const responseNotes = response === normal
      ? `${notes} 业务失败时 \`status\` 非 \`0\`；身份失效返回 \`HTTP 401\`，无权限返回 \`HTTP 403\`。`
      : notes
    return { id:`${method} ${path}`,group:'gateway',method,path,purpose,parameters,response,auth,notes:responseNotes,
      example:`curl '${base}${examplePath}' -X ${method}${headers}${method==='POST'?` -H 'Content-Type: application/json' --data '${payload}'`:''}` }
  })
}
