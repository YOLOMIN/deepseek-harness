import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
const release = resolve(process.argv[2] ?? 'build/staging')
const home = await mkdtemp(join(tmpdir(), 'dsh-offline-web-'))
let identityRevoked = false
const upstream = createServer((request, response) => {
  if (request.url === '/api/aiops/health') { response.writeHead(200, { 'content-type': 'application/json' }); response.end('{"status":0}') }
  else if (!identityRevoked && request.url === '/mcp' && request.headers.authorization === 'Bearer offline-smoke-platform-token' && request.headers.user === 'offline-smoke-user') {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'offline-smoke', version: '1.0.0' } } }))
  } else { response.writeHead(401); response.end('{"status":401}') }
})
await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
const upstreamOrigin = `http://127.0.0.1:${upstream.address().port}`
async function freePort() {
  const server = createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  return port
}
const webPort = await freePort()
const gatewayPort = await freePort()
const env = { PATH: '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8', DSH_HOME: join(home, 'data'), DSH_CONFIG_DIR: join(release, 'config'), DSH_HOST: '127.0.0.1', DSH_PORT: String(webPort), DSH_GATEWAY_HOST: '127.0.0.1', DSH_GATEWAY_PORT: String(gatewayPort), DSH_IDENTITY_MODE: 'endpoint', DSH_PLATFORM_ORIGIN: upstreamOrigin, DSH_CONSOLE_ORIGIN: `http://127.0.0.1:${webPort}`, DSH_REGISTRY_ORIGIN: upstreamOrigin, DSH_RAG_ORIGIN: upstreamOrigin, DSH_RAG_AUTH_ORIGIN: upstreamOrigin, DSH_RAG_USERNAME: 'offline-probe', DSH_RAG_PASSWORD: 'offline-probe', DSH_TELEMETRY_DISABLED: '1', DSH_GATEWAY_AUTH_TOKENS: 'offline-smoke-only-token', DSH_PLATFORM_SERVICE_TOKEN: 'offline-smoke-platform-token', DSH_USER_SUBJECT_KEY: '1'.repeat(64) }
const child = spawn(join(release, 'bin/dsh'), [], { env, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
let failedSpawn
child.on('error', error => { failedSpawn = error })
child.stdout.on('data', chunk => { output += chunk })
child.stderr.on('data', chunk => { output += chunk })
try {
  let ready = false
  for (let attempt = 0; attempt < 45; attempt++) {
    if (failedSpawn) throw failedSpawn
    if (child.exitCode !== null) throw new Error(`Service exited ${child.exitCode}: ${output}`)
    if (output.includes('did not activate')) throw new Error(`Plugin activation failed: ${output}`)
    try {
      const response = await fetch(`http://127.0.0.1:${gatewayPort}/health`, { signal: AbortSignal.timeout(1000) })
      if (response.status === 200) { ready = true; break }
    } catch (error) {
      if (attempt === 44) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
  if (!ready) throw new Error(`Startup timeout: ${output}`)
  const response = await fetch(`http://127.0.0.1:${webPort}/`)
  if (response.status !== 200 || !(await response.text()).includes('__DSH_PUBLIC_SHELL__')) throw new Error('Anonymous public entry failed')
  for (const path of ['/platform-setup', '/platform-setup.html']) {
    if ((await fetch(`http://127.0.0.1:${webPort}${path}`)).status !== 200) throw new Error(`Public page unavailable: ${path}`)
  }
  for (const path of ['/api-docs', '/api-docs/catalog']) {
    if ((await fetch(`http://127.0.0.1:${webPort}${path}`)).status !== 404) throw new Error(`Removed public documentation route is available: ${path}`)
  }
  if ((await fetch(`http://127.0.0.1:${webPort}/platform-setup/config`)).status !== 401) throw new Error('Anonymous configuration exposed')
  const denied = await fetch(`http://127.0.0.1:${gatewayPort}/api/aiops/sessions`)
  if (denied.status !== 401) throw new Error(`Unauthenticated Gateway returned ${denied.status}, expected 401`)
  const webOrigin = `http://127.0.0.1:${webPort}`
  const ownerToken = /[?&]token=([A-Za-z0-9_-]+)/u.exec(output)?.[1]
  if (!ownerToken) throw new Error('Owner setup token unavailable')
  const ownerAuth = await fetch(`${webOrigin}/platform-setup/auth`, {
    method: 'POST', redirect: 'manual', headers: { Origin: webOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: ownerToken }),
  })
  const ownerCookie = ownerAuth.headers.get('set-cookie')?.split(';')[0]
  if (ownerAuth.status !== 303 || !ownerCookie) throw new Error('Independent owner authentication failed')
  const configuration = await (await fetch(`${webOrigin}/platform-setup/config`, { headers: { Cookie: ownerCookie } })).json()
  const configured = await fetch(`${webOrigin}/platform-setup/config`, {
    method: 'POST', headers: { Cookie: ownerCookie, Origin: webOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: configuration.revision, defaultPlatformId: 'smoke-platform',
      operationsPlatformsJson: JSON.stringify([{ id: 'smoke-platform', name: 'Offline test platform', inboundToken: 'offline-smoke-only-token',
        loginUrl: `${upstreamOrigin}/api/aiops/login`, authToken: 'offline-smoke-platform-token', ticketLoginUrl: '', healthUrl: `${upstreamOrigin}/api/aiops/health` }]) }),
  })
  if (configured.status !== 200) throw new Error('Platform configuration setup failed')
  const admitted = await fetch(`http://127.0.0.1:${gatewayPort}/api/aiops/sessions`, { headers: { Authorization: 'Bearer offline-smoke-only-token', 'user': 'offline-smoke-user' } })
  const history = await admitted.json()
  if (admitted.status !== 200 || history.status !== 0 || !Array.isArray(history.data) || history.data.length !== 0) throw new Error(`Authenticated Gateway did not return isolated empty history: HTTP ${admitted.status} ${JSON.stringify(history)}`)
  const issued = await fetch(`http://127.0.0.1:${gatewayPort}/api/aiops/browser-session`, {
    method: 'POST', headers: { Authorization: 'Bearer offline-smoke-only-token', 'user': 'offline-smoke-user', 'Content-Type': 'application/json' }, body: '{}',
  })
  const issuedReply = await issued.json()
  if (issuedReply.status !== 0 || typeof issuedReply.data?.url !== 'string') throw new Error('Browser session issuance failed')
  const entry = await fetch(issuedReply.data.url, { redirect: 'manual' })
  const setCookie = entry.headers.get('set-cookie') ?? ''
  if (entry.status !== 302 || !setCookie.includes('HttpOnly')) throw new Error('Browser entry did not set a protected session cookie')
  const cookie = setCookie.split(';')[0]
  const replay = await fetch(issuedReply.data.url, { redirect: 'manual' })
  if (replay.status !== 401) throw new Error('Browser entry ticket was reusable')
  const page = await fetch(`http://127.0.0.1:${webPort}/`, { headers: { Cookie: cookie } })
  const html = await page.text()
  if (page.status !== 200 || !html.includes('__DSH_PLATFORM_AUTH_ORIGIN__')) throw new Error('Authenticated Web composition did not render platform identity bootstrap')
  const checkIdentity = () => fetch(`http://127.0.0.1:${webPort}/platform-auth/identity`, {
    method: 'POST', headers: { Cookie: cookie, Origin: `http://127.0.0.1:${webPort}`, 'Content-Type': 'application/json' }, body: '{}',
  })
  const browserIdentity = await checkIdentity()
  const browserReply = await browserIdentity.json()
  if (browserIdentity.status !== 200 || browserReply.result?.value?.name !== 'offline-smoke-user') throw new Error('Authenticated browser identity failed')
  identityRevoked = true
  const revoked = await checkIdentity()
  if (revoked.status !== 401) throw new Error('Revoked platform identity retained browser authorization')
  const afterRevocation = await fetch(`http://127.0.0.1:${webPort}/`, { headers: { Cookie: cookie } })
  if (afterRevocation.status !== 200 || !(await afterRevocation.text()).includes('__DSH_PUBLIC_SHELL__')) throw new Error('Revoked identity did not return to public entry')
  console.log('Offline Web/Gateway activated; isolated history, one-use browser login, real Web bootstrap and identity revocation passed. No model or production commands were invoked.')
} finally {
  if (child.exitCode === null) {
    child.kill('SIGTERM')
    await new Promise(resolve => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve() }, 5000)
      child.once('close', () => { clearTimeout(timer); resolve() })
    })
  }
  await new Promise(resolve => upstream.close(resolve))
  await rm(home, { recursive: true, force: true })
}
