// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { SlotTestRuntime, usePinnedBrowserLanguages } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { apply, inject } from '../src/client/index.ts'

usePinnedBrowserLanguages('zh-CN')
afterEach(cleanup)

function Frame({ renderSlot }: PropsRenderSlots<'shell.overlay'>) {
  return <>{renderSlot('shell.overlay', {})}</>
}

it('opens the registered evaluation overlay through the feature archive handler', async () => {
  const runtime = await SlotTestRuntime.create()
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('layout', { selectPanel: vi.fn() })
  let handler: ((id: ReturnType<typeof SessionId>) => Promise<void> | undefined) | undefined
  runtime.ctx.provide('uiWorkspace', {
    registerArchiveHandler(value: typeof handler) { handler = value; return () => {} },
  })
  await runtime.root.declare({ 'shell.overlay': { kind: 'list', scope: 'root' } } as never, Frame as never)
  expect(inject).toContain('remoteAccess')
  await runtime.mount({ inject: ['slots', 'locale', 'layout', 'remoteAccess', 'uiWorkspace'], apply })
  runtime.renderRoot()
  let completion: Promise<void> | undefined
  await act(async () => { completion = handler!(SessionId('diagnosis-one')) })
  expect(await screen.findByRole('dialog')).toBeTruthy()
  const cancel = screen.getAllByRole('button', { name: '取消' })[1]!
  const rejected = expect(completion).rejects.toMatchObject({ name: 'AbortError' })
  fireEvent.click(cancel)
  await rejected
  await runtime.dispose()
})
