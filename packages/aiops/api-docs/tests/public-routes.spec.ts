import { createServer } from 'node:http'
import { afterEach, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.ts'

const cleanup: Array<() => Promise<unknown>> = []
afterEach(async () => { while (cleanup.length) await cleanup.pop()!() })

it('serves anonymous documentation and current descriptors without granting business access', async () => {
  const ctx = new Context()
  const routes = new Map<string, { handler: import('node:http').RequestListener }>()
  ctx.provide('webServer', { register: (route: { path: string; handler: import('node:http').RequestListener }) => {
    routes.set(route.path, route)
    return () => { routes.delete(route.path) }
  } } as never)
  let descriptors: import('@deepseek-ai/dsh-typert-protocol').InvocationDescriptor[] = []
  ctx.provide('typert', { local: { list: () => descriptors } } as never)
  const plugin = ctx.plugin({ apply })
  await plugin
  const server = createServer((req, res) => {
    const route = routes.get(req.url ?? '')
    if (route === undefined) { res.writeHead(401).end(); return }
    route.handler(req, res)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanup.push(async () => {
    await new Promise<void>((resolve) => { server.close(() =>{  resolve() }); server.closeAllConnections() })
    await ctx.fiber.dispose()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('missing address')
  const origin = `http://127.0.0.1:${address.port}`
  expect((await fetch(`${origin}/api-docs`)).status).toBe(200)
  expect((await fetch(`${origin}/api-docs`, { method: 'POST' })).status).toBe(405)
  expect((await fetch(`${origin}/`)).status).toBe(401)
  const read = async () => (await (await fetch(`${origin}/api-docs/catalog`)).json()) as { entries: Array<{ path: string }> }
  expect((await read()).entries).toHaveLength(20)
  descriptors = [{ namespace: 'demo', method: 'list', description: 'Live descriptor', parameters: [], result: { mode: 'src' } }] as never
  expect((await read()).entries.some(entry => entry.path === '/api/demo/list')).toBe(false)
  expect((await read()).entries.every(entry => !entry.path.startsWith('/api/session/'))).toBe(true)
  await plugin.dispose()
  expect((await fetch(`${origin}/api-docs`)).status).toBe(401)
})
