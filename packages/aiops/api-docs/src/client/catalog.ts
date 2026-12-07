/** API reference projected without invoking business methods. */
export interface Entry { id:string; group:'gateway'; method:string; path:string; purpose:string; auth:string; parameters:unknown; response:unknown; example:string; notes:string }
/** Platform endpoint descriptions use runtime addresses and credential placeholders only. */
export function gatewayEntries(origin:string,webOrigin:string):Entry[] {
  const delegation='Authorization: Bearer <GATEWAY_TOKEN>；chat 使用 JSON body.user，其余私有 Gateway 接口使用 X-SCMMS-User: <USER_SUBJECT>。主体由接入平台认证并签发，不能填写用户名替代。'
  const normal='{status:0,msg:"",data:...}；业务失败 status 非 0；身份失效 HTTP 401，无权限 HTTP 403。'
  const rows:Array<[string,string,string,unknown,string,string,string]>=[
    ['GET','/health','Gateway 与上游健康检查',{},'{ok,platform,upstream|error}','公开健康探针','上游不可达返回 502。当前平台容器与 Gateway 同机，示例使用 127.0.0.1；跨机部署应使用平台实际可达的 Gateway 地址。'],
    ['POST','/api/aiops/browser-session','签发浏览器单次入口',{ tab:'可选目标页签，如 agents、skills、mcp、sessions' },'{status:0,data:{url:"<一次性入口URL>"}}',delegation,'仅供平台服务端调用，返回主 Web 服务的 /platform-entry URL；一分钟有效、单次兑换。'],
    ['GET','/platform-entry','兑换单次入口并进入 DSH',{ ticket:'由 browser-session 返回的随机票据' },'HTTP 302，设置 HttpOnly dsh_platform_session Cookie','有效单次入口票据','位于主 Web 服务，不是 Gateway 监听端口；旧 /console 已移除。'],
    ['POST','/api/aiops/chat','诊断对话（SSE）',{ message:'string，必填',user:'外部模式必填的密封主体',sessionId:'string，可选，仅限当前用户拥有的会话',sandboxMode:'可选；当前固定 read-only，传其他值返回 409' },'text/event-stream；event: <事件名>，data: <JSON>',delegation,'原生诊断使用固定执行策略，模式不一致返回 409。'],
    ['POST','/api/aiops/cancel','取消诊断',{ sessionId:'string' },normal,delegation,'仅允许取消自己的诊断。'],
    ['GET','/api/aiops/sessions','当前用户诊断历史',{},normal,delegation,'不返回其他用户会话。'],
    ['GET','/api/aiops/overview','诊断统计',{},'{status:0,data:{monthlySessions,totalSessions,activeSessions,averageDurationMs,recent}}',delegation,'真实记录统计；recent 最多 10 条。'],
    ['GET','/api/aiops/session','诊断详情',{ id:'查询参数，会话 ID' },normal,delegation,'校验会话归属。'],
    ['POST','/api/aiops/solutions/{id}/approve','批准方案并下发',{ id:'路径参数',reason:'可选审批说明' },normal,delegation,'接入平台复核权限；不自动重试审批。'],
    ['POST','/api/aiops/solutions/{id}/reject','驳回方案',{ id:'路径参数',reason:'可选驳回原因' },normal,delegation,'Gateway持有服务端凭证，不下发浏览器。'],
    ['GET','/api/aiops/solutions/{id}/executions','读取执行结果',{ id:'路径参数' },normal,delegation,'返回接入平台实际执行记录。'],
  ]
  return rows.map(([method,path,purpose,parameters,response,auth,notes])=> {
    const privateGateway = path.startsWith('/api/aiops/')
    const base = path === '/platform-entry' ? webOrigin : origin
    const headers = privateGateway ? " -H 'Authorization: Bearer <GATEWAY_TOKEN>'" + (path === '/api/aiops/chat' ? '' : " -H 'X-SCMMS-User: <USER_SUBJECT>'") : ''
    const payload = path === '/api/aiops/chat' ? JSON.stringify({ user:'<USER_SUBJECT>',message:'请诊断故障' })
      : path === '/api/aiops/cancel' ? JSON.stringify({ sessionId:'<SESSION_ID>' }) : '{}'
    const query = path === '/api/aiops/session' ? '?id=<SESSION_ID>'
      : path === '/platform-entry' ? '?ticket=<ONE_TIME_TICKET>' : ''
    const examplePath = path.replace('{id}','<SOLUTION_ID>') + query
    return { id:`${method} ${path}`,group:'gateway',method,path,purpose,parameters,response,auth,notes,
      example:`curl '${base}${examplePath}' -X ${method}${headers}${method==='POST'?` -H 'Content-Type: application/json' --data '${payload}'`:''}` }
  })
}
