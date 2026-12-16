import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { createScope } from '@deepseek-ai/dsh-scope'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import AiopsMcpController from '../src/index.ts'
import type { Config } from '../src/index.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()!()
})

async function mcpServer(): Promise<{ origin: string; initializations: () => number }> {
  let count = 0
  const server = createServer((req, res) => {
    void (async () => {
      const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
      if (req.method === 'GET' && req.url?.startsWith('/v0/servers')) {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify({ servers: [{ server: { name: 'ks-scmms-ops', remotes: [{ type: 'streamable-http', url: origin }] } }] }))
        return
      }
      if (req.method !== 'POST') {
        res.writeHead(405).end()
        return
      }
      const chunks: Buffer[] = []
      for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(Buffer.from(chunk))
      const rpc = JSON.parse(Buffer.concat(chunks).toString()) as { id?: number; method: string }
      if (rpc.id === undefined) {
        res.writeHead(202).end()
        return
      }
      if (rpc.method === 'initialize' && req.headers['x-scmms-user'] === 'rejected-subject') {
        res.writeHead(401).end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, error: { message: 'unauthorized' } }))
        return
      }
      if (rpc.method === 'initialize') count += 1
      const result = rpc.method === 'initialize'
        ? { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'probe', version: '1' } }
        : rpc.method === 'tools/list'
          ? { tools: [{ name: 'identity', description: 'Read identity', inputSchema: { type: 'object', properties: {} } }] }
          : { content: [{ type: 'text', text: 'ok' }] }
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }))
    })().catch(() => res.writeHead(500).end())
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  }))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('MCP probe address missing')
  return { origin: `http://127.0.0.1:${address.port}`, initializations: () => count }
}

async function fixture(): Promise<{
  ctx: Context
  controller: AiopsMcpController
  origin: string
  initializations: () => number
  agentCtx: (id: string) => Promise<Context>
}> {
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(ToolRuntime)
  const probe = await mcpServer()
  const directory = await mkdtemp(join(tmpdir(), 'dsh-mcp-mount-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const config: Config = {
    registryOrigin: probe.origin,
    namespaceId: 'public',
    authToken: 'probe-token',
    consoleOrigin: '',
    consoleUsername: '',
    consolePassword: '',
    settingsPath: join(directory, 'settings.json'),
    requestTimeoutMs: 5000,
    consoleTimeoutMs: 5000,
  }
  const controller = new AiopsMcpController(ctx, config)
  await controller.connect({ name: 'ks-scmms-ops' })

  async function agentCtx(id: string): Promise<Context> {
    const agent = { id: SessionId(id) } as never as Agent
    const scope = createScope(ctx, agent)
    Object.defineProperty(agent, 'ctx', { value: scope.ctx })
    return scope.ctx
  }
  return { ctx, controller, ...probe, agentCtx }
}

it('reuses one mount for sequential and concurrent calls in the same Agent', async () => {
  const { controller, origin, initializations, agentCtx } = await fixture()
  const scoped = await agentCtx('same-agent')
  const signal = new AbortController().signal
  await Promise.all([
    controller.mountForAgent(scoped, 'subject', origin, signal),
    controller.mountForAgent(scoped, 'subject', origin, signal),
  ])
  await controller.mountForAgent(scoped, 'subject', origin, signal)
  expect(initializations()).toBe(2)
})

it('allows the same server in different Agent scopes', async () => {
  const { controller, origin, initializations, agentCtx } = await fixture()
  const signal = new AbortController().signal
  await Promise.all([
    controller.mountForAgent(await agentCtx('agent-a'), 'subject', origin, signal),
    controller.mountForAgent(await agentCtx('agent-b'), 'subject', origin, signal),
  ])
  expect(initializations()).toBe(3)
})

it('allows remounting after disconnect and scope disposal', async () => {
  const { controller, origin, initializations, agentCtx } = await fixture()
  const signal = new AbortController().signal
  const scoped = await agentCtx('replaceable-agent')
  await controller.mountForAgent(scoped, 'subject', origin, signal)
  await scoped.fiber.dispose()
  const remounted = await agentCtx('replaceable-agent')
  await controller.mountForAgent(remounted, 'subject', origin, signal)
  await controller.disconnect({ name: 'ks-scmms-ops' })
  await controller.connect({ name: 'ks-scmms-ops' })
  await controller.mountForAgent(remounted, 'subject', origin, signal)
  expect(initializations()).toBe(5)
})

it('does not fail Agent setup when user-scoped MCP authentication is rejected', async () => {
  const { controller, origin, agentCtx } = await fixture()
  const scoped = await agentCtx('unauthorized-agent')
  await expect(controller.mountForAgent(
    scoped,
    'rejected-subject',
    origin,
    new AbortController().signal,
  )).resolves.toBeUndefined()
  const page = await controller.list({ page: 1, pageSize: 10 })
  expect(page.rows[0]?.connected).toBe(false)
})
