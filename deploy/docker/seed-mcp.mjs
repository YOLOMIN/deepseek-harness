import { createCipheriv, randomBytes } from 'node:crypto'

const required = ['DSH_PLATFORM_ORIGIN', 'DSH_PLATFORM_SERVICE_TOKEN', 'DSH_REGISTRY_TOKEN', 'DSH_USER_SUBJECT_KEY', 'NACOS_USERNAME', 'NACOS_PASSWORD']
for (const name of required) {
  if (!process.env[name]) throw new Error(`Missing environment variable: ${name}`)
}
const platform = new URL(process.env.DSH_PLATFORM_ORIGIN)
const registryOrigin = `http://127.0.0.1:${process.env.NACOS_REGISTRY_HOST_PORT ?? '19080'}`
const consoleOrigin = `http://127.0.0.1:${process.env.NACOS_CONSOLE_HOST_PORT ?? '18080'}`
const name = process.env.DSH_PLATFORM_MCP_NAME ?? 'ks-scmms-ops'
const loginName = process.env.SEED_MCP_LOGIN_NAME ?? 'sysadm'

const existingResponse = await fetch(`${registryOrigin}/v0/servers`, {
  headers: { Authorization: `Bearer ${process.env.DSH_REGISTRY_TOKEN}` },
})
if (!existingResponse.ok) throw new Error(`Registry read failed: HTTP ${existingResponse.status}`)
const existing = await existingResponse.json()
if ((existing.servers ?? []).some(row => row.server?.name === name)) {
  console.log(`MCP server already registered: ${name}`)
  process.exit(0)
}

const nonce = randomBytes(12)
const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.DSH_USER_SUBJECT_KEY, 'hex'), nonce)
const encrypted = Buffer.concat([cipher.update(loginName, 'utf8'), cipher.final()])
const subject = 'su_' + Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString('base64url')
const endpoint = new URL('/mcp', platform).href
const headers = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
  Authorization: `Bearer ${process.env.DSH_PLATFORM_SERVICE_TOKEN}`,
  'X-SCMMS-User': subject,
}
async function postMcp(body, sessionId) {
  return fetch(endpoint, {
    method: 'POST',
    headers: sessionId === undefined ? headers : { ...headers, 'Mcp-Session-Id': sessionId },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
}
const initialized = await postMcp({
  jsonrpc: '2.0', id: 1, method: 'initialize',
  params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'dsh-docker-seed', version: '1.0' } },
})
if (!initialized.ok) throw new Error(`Platform MCP initialize failed: HTTP ${initialized.status}`)
const sessionId = initialized.headers.get('mcp-session-id') ?? undefined
await postMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, sessionId)
const toolsResponse = await postMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, sessionId)
if (!toolsResponse.ok) throw new Error(`Platform tools/list failed: HTTP ${toolsResponse.status}`)
const toolsPayload = await toolsResponse.json()
const tools = (toolsPayload.result?.tools ?? []).map(tool => ({
  name: tool.name, description: tool.description ?? '', inputSchema: tool.inputSchema,
}))
if (tools.length === 0) throw new Error('Platform returned no MCP tools')

const login = await fetch(`${consoleOrigin}/v1/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ username: process.env.NACOS_USERNAME, password: process.env.NACOS_PASSWORD }),
})
if (!login.ok) throw new Error(`Nacos login failed: HTTP ${login.status}`)
const { accessToken } = await login.json()
const body = new URLSearchParams({
  namespaceId: 'public',
  mcpName: name,
  serverSpecification: JSON.stringify({
    name, protocol: 'mcp-streamable', frontProtocol: 'mcp-streamable',
    description: '集中运维平台 MCP（Docker 联调）', versionDetail: { version: '1.1.0' },
    remoteServerConfig: { exportPath: '/mcp' }, capabilities: ['TOOL'], enabled: true,
  }),
  endpointSpecification: JSON.stringify({
    type: 'DIRECT',
    data: { address: platform.hostname, port: platform.port || (platform.protocol === 'https:' ? '443' : '80'), protocol: platform.protocol.replace(':', '') },
  }),
  toolSpecification: JSON.stringify({ tools }),
})
const registered = await fetch(`${consoleOrigin}/v3/console/ai/mcp?accessToken=${encodeURIComponent(accessToken)}`, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body,
})
const reply = await registered.json()
if (!registered.ok || (reply.code !== undefined && reply.code !== 0)) {
  throw new Error(`Nacos MCP registration failed: HTTP ${registered.status} ${reply.message ?? ''}`)
}
console.log(`Registered ${name} with ${tools.length} tools in the integration Nacos.`)
