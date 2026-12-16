import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.ts'

afterEach(async () => { vi.unstubAllEnvs() })

it('keeps API documentation in the app and registers no public routes', async () => {
  vi.stubEnv('DSH_GATEWAY_PUBLIC_ORIGIN', 'http://127.0.0.1:3081')
  const ctx = new Context()
  const register = vi.fn(() => () => {})
  ctx.provide('webServer', { register } as never)
  const plugin = ctx.plugin({ apply })
  await plugin
  expect(register).not.toHaveBeenCalled()
  await plugin.dispose()
})
