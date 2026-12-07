/** API reference dictionaries. */
export const NS = 'platformApiDocs'
export const zh = {
  panel:'对外 API 说明', search:'搜索用途或路径', refresh:'刷新接口目录',title:'DSH 对外 API',
  intro:'本页只列集中运维平台与 DSH 之间的对接接口，不包含 DSH 本地管理或原生 Remote 接口。调用示例使用当前运行环境地址；凭据以占位符表示。文档无需登录，实际调用仍需身份认证与授权。',
  auth:'认证与权限',parameters:'请求参数',response:'响应结构',example:'调用示例',notes:'约束',
  gateway:'集中运维平台对接',native:'原生 Remote',count:'接口总数',empty:'没有匹配接口',
  nativeAuth:'有效平台会话 Cookie 与服务端 Remote 授权。非浏览器集成使用独立 Bearer 凭证，不可替代最终用户委托授权。',
  nativeNotes:'仅列当前客户端挂载契约。资源标识仍受所有权与访问策略校验。流式方法使用 DSH SDK / WebSocket，不使用普通 HTTP 单次请求。',
  envelope:'成功：{type:"server-response",rpcId,result:{ok:true,value:<结构>}}；失败：result:{ok:false,error:{code,message,details}}。',
  stream:'使用 DSH SDK 调用此流式方法，不能当作普通 HTTP JSON 请求。',
} as const
export const en: Record<keyof typeof zh,string> = {
  panel:'External API Reference',search:'Search purpose or path',refresh:'Refresh catalog',title:'DSH External APIs',
  intro:'Only APIs between the operations platform and DSH are listed; DSH local management and native Remote APIs are excluded. Examples use runtime addresses and credential placeholders. Documentation is public; API calls still require authentication and authorization.',
  auth:'Authentication and permissions',parameters:'Request parameters',response:'Response schema',example:'Example',notes:'Constraints',
  gateway:'Operations platform integration',native:'Native Remote',count:'Endpoints',empty:'No matching endpoints',
  nativeAuth:'Valid platform session cookie and server Remote authorization. Non-browser integrations use a separate Bearer credential, not a replacement for end-user delegation.',
  nativeNotes:'Only mounted Client contracts are listed. Resource ownership and access policies remain enforced. Streams require the DSH SDK / WebSocket.',
  envelope:'Success: {type:"server-response",rpcId,result:{ok:true,value:<schema>}}. Failure: result:{ok:false,error:{code,message,details}}.',
  stream:'Use the DSH SDK for this Remote stream, not a unary HTTP JSON request.',
}
export type Key = keyof typeof zh
