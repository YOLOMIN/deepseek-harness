import { expect, it } from 'vitest'

it('wraps array structuredContent before MCP SDK result validation', async () => {
  const transport = await import('../src/transport.ts')
  const factory = Reflect.get(transport, 'createStructuredContentCompatibilityFetch') as (
    next: typeof fetch,
  ) => typeof fetch
  expect(factory).toBeTypeOf('function')
  const response = await factory(async () => new Response(JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    result: { content: [], structuredContent: [{ id: 1, name: 'node-a' }] },
  }), { headers: { 'Content-Type': 'application/json' } }))(new Request('http://mcp.test'))
  const payload = await response.json()
  expect(payload.result.structuredContent).toEqual({ data: [{ id: 1, name: 'node-a' }] })
})

it('leaves object structuredContent unchanged', async () => {
  const transport = await import('../src/transport.ts')
  const factory = Reflect.get(transport, 'createStructuredContentCompatibilityFetch') as (
    next: typeof fetch,
  ) => typeof fetch
  expect(factory).toBeTypeOf('function')
  const original = { content: [], structuredContent: { data: [{ id: 1 }] } }
  const response = await factory(async () => new Response(JSON.stringify({
    jsonrpc: '2.0', id: 1, result: original,
  }), { headers: { 'Content-Type': 'application/json' } }))(new Request('http://mcp.test'))
  expect(await response.json()).toEqual({ jsonrpc: '2.0', id: 1, result: original })
})
