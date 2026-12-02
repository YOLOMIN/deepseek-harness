import { afterEach, expect, it, vi } from 'vitest'
import { operationsHealth, operationsLogin, operationsTicketLogin, platformBrowserAccount } from '../src/client/operations-platform.ts'

const platform = {
  id: 'other', name: 'Other', loginUrl: 'https://adapter.example/login',
  ticketLoginUrl: 'https://adapter.example/ticket', healthUrl: 'https://adapter.example/health',
}

afterEach(() => { vi.unstubAllGlobals() })

it('uses the selected adapter for login, ticket exchange, and health checks', async () => {
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(JSON.stringify({ status: 0, data: { role: 2 } })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ status: 0, data: { username: 'operator', role: 1 } })))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
  await expect(operationsLogin(platform, 'operator', 'secret')).resolves.toMatchObject({ status: 0, role: 2 })
  await expect(operationsTicketLogin(platform, 'one-time')).resolves.toMatchObject({ status: 0, username: 'operator', role: 1 })
  await expect(operationsHealth(platform)).resolves.toBe(true)
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([platform.loginUrl, platform.ticketLoginUrl, platform.healthUrl])
  expect(fetchMock.mock.calls[0]![1]!.body).toBe(JSON.stringify({ username: 'operator', password: 'secret' }))
  expect(fetchMock.mock.calls[1]![1]!.body).toBe(JSON.stringify({ ticket: 'one-time' }))
})

it('sanitizes adapter responses and does not contact an absent health endpoint', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
    status: 0, msg: 42, data: { username: 42, role: 'admin', token: 'do-not-forward' },
  })))
  vi.stubGlobal('fetch', fetchMock)
  await expect(operationsLogin(platform, 'operator', 'secret')).resolves.toEqual({
    status: 0, msg: undefined, username: undefined, role: undefined,
  })
  await expect(operationsHealth({ ...platform, healthUrl: '' })).resolves.toBe(false)
  expect(fetchMock).toHaveBeenCalledOnce()
})

it('uses only the injected Host account origin and includes the browser credential', async () => {
  vi.stubGlobal('crypto', undefined)
  vi.stubGlobal('window', { __DSH_PLATFORM_AUTH_ORIGIN__: 'http://console.example:3081' })
  const fetchMock = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ result: { ok: true, value: { name: 'trusted-user', role: 1 } } }))
    .mockResolvedValueOnce(Response.json({ result: { ok: true, value: null } }))
  vi.stubGlobal('fetch', fetchMock)
  await expect(platformBrowserAccount('identity')).resolves.toEqual({ name: 'trusted-user', role: 1, providerId: 'scmms' })
  await expect(platformBrowserAccount('logout')).resolves.toBeNull()
  expect(fetchMock.mock.calls[0]![0]).toBe('http://console.example:3081/platform-auth/identity')
  expect(fetchMock.mock.calls[1]![0]).toBe('http://console.example:3081/platform-auth/logout')
  expect(fetchMock.mock.calls[0]![1]!.credentials).toBe('include')
})

it('does not fabricate an account when the Host account service is missing or refuses identity', async () => {
  vi.stubGlobal('window', {})
  const fetchMock = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetchMock)
  await expect(platformBrowserAccount('identity')).resolves.toBeNull()
  await expect(platformBrowserAccount('logout')).rejects.toThrow('not configured')
  expect(fetchMock).not.toHaveBeenCalled()
  vi.stubGlobal('window', { __DSH_PLATFORM_AUTH_ORIGIN__: 'http://console.example:3081' })
  fetchMock.mockResolvedValue(new Response(null, { status: 401 }))
  await expect(platformBrowserAccount('identity')).resolves.toBeNull()
  await expect(platformBrowserAccount('logout')).rejects.toThrow('sign-out failed')
})
