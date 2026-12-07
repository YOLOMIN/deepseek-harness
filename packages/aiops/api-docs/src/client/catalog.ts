/** API reference projected without invoking business methods. */
export interface Entry { id:string; group:'gateway'|'local'; method:string; path:string; purpose:string; auth:string; parameters:unknown; response:unknown; example:string; notes:string }
/** Gateway endpoint descriptions contain placeholders, never deployment credentials. */
export function gatewayEntries(origin:string):Entry[] {
  const delegation='Authorization: Bearer <GATEWAY_TOKEN>；chat 使用 JSON body.user，其余私有 Gateway 接口使用 X-SCMMS-User: <USER_SUBJECT>。主体由接入平台认证并签发，不能填写用户名替代。'
  const cookie='HttpOnly dsh_platform_session；credentials: include；仅允许配置的控制台来源跨域。'
  const localCookie='HttpOnly dsh-auth-*；credentials: include；Cookie 由 DSH 签名并绑定当前 Web 地址。'
  const normal='{status:0,msg:"",data:...}；业务失败 status 非 0；身份失效 HTTP 401，无权限 HTTP 403。'
  const rows:Array<[string,string,string,unknown,string,string,string]>=[
    ['GET','/api-docs','公开接口说明页面',{},'text/html，无凭据或业务数据','无需登录','主 Web 服务提供，只开放文档，不授予业务权限。'],
    ['GET','/api-docs/catalog','当前运行实例接口目录',{},'{entries: Entry[]}，含接口参数、响应及示例','无需登录','列出平台对接及 DSH 本地账户、平台配置管理 HTTP 接口，不展开 DSH 原生 Remote 接口。'],
    ['GET','/health','Gateway 与上游健康检查',{},'{ok,platform,upstream|error}','公开健康探针','上游不可达返回 502。'],
    ['POST','/api/aiops/browser-session','签发浏览器单次入口',{ tab:'可选目标页签，如 agents、skills、mcp、sessions' },'{status:0,data:{url:"<一次性入口URL>"}}',delegation,'仅供平台服务端调用，返回主 Web 服务的 /platform-entry URL；一分钟有效、单次兑换。'],
    ['GET','/platform-entry','兑换单次入口并进入 DSH',{ ticket:'由 browser-session 返回的随机票据' },'HTTP 302，设置 HttpOnly dsh_platform_session Cookie','有效单次入口票据','位于主 Web 服务，不是 Gateway 监听端口；旧 /console 已移除。'],
    ['POST','/api/aiops/chat','诊断对话（SSE）',{ message:'string，必填',user:'外部模式必填的密封主体',sessionId:'string，可选，仅限当前用户拥有的会话',sandboxMode:'可选：read-only | workspace-write | danger-full-access' },'text/event-stream；event: <事件名>，data: <JSON>',delegation,'原生诊断使用固定执行策略，模式不一致返回 409。'],
    ['POST','/api/aiops/cancel','取消诊断',{ sessionId:'string' },normal,delegation,'仅允许取消自己的诊断。'],
    ['GET','/api/aiops/sessions','当前用户诊断历史',{},normal,delegation,'不返回其他用户会话。'],
    ['GET','/api/aiops/overview','诊断统计',{},'{status:0,data:{monthlySessions,totalSessions,activeSessions,averageDurationMs,recent}}',delegation,'真实记录统计；recent 最多 10 条。'],
    ['GET','/api/aiops/session','诊断详情',{ id:'查询参数，会话 ID' },normal,delegation,'校验会话归属。'],
    ['POST','/api/aiops/solutions/{id}/approve','批准方案并下发',{ id:'路径参数',reason:'可选审批说明' },normal,delegation,'接入平台复核权限；不自动重试审批。'],
    ['POST','/api/aiops/solutions/{id}/reject','驳回方案',{ id:'路径参数',reason:'可选驳回原因' },normal,delegation,'Gateway持有服务端凭证，不下发浏览器。'],
    ['GET','/api/aiops/solutions/{id}/executions','读取执行结果',{ id:'路径参数' },normal,delegation,'返回接入平台实际执行记录。'],
    ['POST','/platform-auth/identity','校验浏览器身份',{},'{result:{ok:true,value:{name,role,providerId}}}；失败 HTTP 401 或 ok:false',cookie,'不信任 localStorage 账号。'],
    ['POST','/platform-auth/logout','注销平台会话',{},'{result:{ok:true,value:null}}',cookie,'撤销会话与关联连接。'],
    ['POST','/platform-auth/diagnosis','会话内方案与审批',{ sessionId:'string',action:'list | detail | executions | approve | reject',solutionId:'非 list 时必填',reason:'可选' },'{result:{ok:true,value:...}}',cookie,'校验会话、方案归属；变更必须人工确认。'],
    ['POST','/api/auth/local-login','DSH 本地账户登录',{ username:'string，本地账户名',password:'string，本地账户口令' },'{status:0,data:{username,role:"admin|user"}}；口令错误 HTTP 401','无需既有会话；必须提供有效的 DSH 本地账户凭据。','成功后签发 HttpOnly dsh-auth-* Cookie。默认账户仅用于首次初始化，生产环境应修改默认口令。'],
    ['POST','/api/auth/local-identity','查询 DSH 本地登录身份',{},'{result:{ok:true,value:{name,role,providerId:"dsh-local"}}}；未登录 HTTP 401',localCookie,'身份只由服务端签名 Cookie 判定，不信任 localStorage；角色 1 为管理员、0 为普通用户。'],
    ['POST','/api/auth/local-logout','退出 DSH 本地登录',{},'{result:{ok:true,value:null}}',localCookie,'过期并清除当前 Web 地址对应的本地会话 Cookie；不影响平台会话或 DeepSeek 模型账户。'],
    ['POST','/api/platform-proxy/health','测试集中运维平台地址与凭证',{ origin:'平台完整来源，如 http://platform.example:9091',token:'平台“智能体对接（MCP）”提供的对接凭证' },'{status:0,msg:""}；未登录 401，配置不完整 400，平台不可达或鉴权失败 502',localCookie,'DSH 主 Web 代理真实调用平台 /mcp initialize，需同时验证平台地址、Token 和密封用户主体；不是无需鉴权的健康检查。'],
  ]
  return rows.map(([method,path,purpose,parameters,response,auth,notes])=> {
    const privateGateway = path.startsWith('/api/aiops/')
    const localRoute = path.startsWith('/api/auth/local-') || path === '/api/platform-proxy/health'
    const browserRoute = path.startsWith('/platform-') || path.startsWith('/api-docs') || localRoute
    const base = browserRoute ? '<DSH_WEB_ORIGIN>' : origin
    const headers = privateGateway ? " -H 'Authorization: Bearer <GATEWAY_TOKEN>'" + (path === '/api/aiops/chat' ? '' : " -H 'X-SCMMS-User: <USER_SUBJECT>'")
      : path.startsWith('/platform-auth/') ? " --cookie 'dsh_platform_session=<SESSION_COOKIE>' -H 'Origin: <DSH_WEB_ORIGIN>'"
        : localRoute && path !== '/api/auth/local-login' ? " --cookie 'dsh-auth-<AUTHORITY_HASH>=<SESSION_COOKIE>'" : ''
    const payload = path === '/api/aiops/chat' ? JSON.stringify({ user:'<USER_SUBJECT>',message:'请诊断故障' })
      : path === '/api/auth/local-login' ? JSON.stringify({ username:'<DSH_USERNAME>',password:'<DSH_PASSWORD>' })
        : path === '/api/platform-proxy/health' ? JSON.stringify({ origin:'<PLATFORM_ORIGIN>',token:'<PLATFORM_TOKEN>' })
          : '<按参数填写 JSON>'
    return { id:`${method} ${path}`,group:localRoute?'local':'gateway',method,path,purpose,parameters,response,auth,notes,
      example:`curl '${base}${path}' -X ${method}${headers}${method==='POST'?` -H 'Content-Type: application/json' --data '${payload}'`:''}` }
  })
}
