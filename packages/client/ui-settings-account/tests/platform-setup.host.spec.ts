import { Context } from '@deepseek-ai/cordis'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local'
import { BrowserAuth } from '../../connection/src/browser-auth.ts'
import { HostConnectionService } from '../../connection/src/rpc-host.ts'
import { installPlatformSetup } from '../src/platform-setup.ts'

const cleanups: Array<() => Promise<unknown>> = []
afterEach(async () => { while (cleanups.length) await cleanups.pop()!() })

it('allows independent owner setup while denying anonymous, delegated and cross-origin writes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'platform-setup-'))
  cleanups.push(() => rm(home, { recursive: true, force: true }))
  const ctx = new Context()
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  await ctx.plugin(LocalCredentialProvider, { path: join(home, 'credentials.json') })
  const auth = await BrowserAuth.create(ctx.root, ctx.credentials, 1)
  const connection = new HostConnectionService(ctx, [], auth)
  connection.registerBrowserAdmission(() => ({ rejection: 401, publicIndex: 'platform sign in' }))
  const value = { operationsPlatformsJson: JSON.stringify([{ id: 'demo', name: 'Demo', loginUrl: 'http://platform.test/login' }]), defaultPlatformId: 'demo' }
  const update = vi.fn(async (_ns: string, patch: object) => { Object.assign(value, patch) })
  ctx.provide('settings', { describe: () => [{ ns: 'ui-settings-account', revision: 1, value }], update } as never)
  const plugin = ctx.plugin({ inject: ['webServer', 'connection', 'settings'], apply: installPlatformSetup })
  await plugin
  const origin = `http://127.0.0.1:${ctx.webServer.port}`
  const entry = await fetch(`${origin}/platform-setup`, { redirect: 'manual' })
  expect(entry.status).toBe(303)
  expect(entry.headers.get('location')).toBe('/platform-setup.html')
  expect((await fetch(`${origin}/platform-setup/config`)).status).toBe(401)
  expect((await fetch(`${origin}/platform-setup/auth`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{"token":"wrong"}',
  })).status).toBe(401)
  const token = new URL(connection.authenticatedUrl(origin)).searchParams.get('token')
  const accepted = await fetch(`${origin}/platform-setup/auth`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }), redirect: 'manual',
  })
  expect(accepted.status).toBe(303)
  const cookie = accepted.headers.get('set-cookie')?.split(';')[0]
  if (cookie === undefined) throw new Error('Missing owner cookie')
  expect((await fetch(`${origin}/platform-setup/config`, { headers: { cookie } })).status).toBe(200)
  const payload = JSON.stringify({ ...value, revision: 1 })
  expect((await fetch(`${origin}/platform-setup/config`, {
    method: 'POST', headers: { cookie, Origin: 'https://foreign.test' }, body: payload,
  })).status).toBe(403)
  expect((await fetch(`${origin}/platform-setup/config`, {
    method: 'POST', headers: { cookie, Origin: origin }, body: payload,
  })).status).toBe(200)
  expect(update).toHaveBeenCalledOnce()
  expect((await fetch(`${origin}/platform-setup/config`, {
    method: 'POST', headers: { cookie, Origin: origin },
    body: JSON.stringify({ ...value, operationsPlatformsJson: '[]', revision: 1 }),
  })).status).toBe(400)
  await plugin.dispose()
  expect((await fetch(`${origin}/platform-setup/config`)).status).toBe(404)
})
