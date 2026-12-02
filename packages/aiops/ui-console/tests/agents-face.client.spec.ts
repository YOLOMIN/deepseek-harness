// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createAiopsAgentsFace } from '../src/client/agents-face.ts'
import { setLayoutService } from '../src/client/initial-tab.ts'

afterEach(() => { vi.useRealTimers(); localStorage.clear() })

it('opens a managed agent in a workspace with server-granted create permission', () => {
  vi.useFakeTimers()
  const openWorkspace = vi.fn(async () => {})
  const selectPanel = vi.fn()
  setLayoutService({ selectPanel })
  const ctx = {
    uiWorkspace: { openWorkspace },
    workspaces: { list: { getSnapshot: () => ({ items: [{ workspaceId: 'foreign' }, { workspaceId: 'platform' }] }) } },
    remoteAccess: { source: (_kind: string, id: string) => ({ getSnapshot: () => id === 'platform' }) },
  }
  createAiopsAgentsFace(ctx as never).openAgentSession('ops-agent')
  expect(openWorkspace).toHaveBeenCalledWith('platform', undefined, { agentPreset: 'ops-agent' })
  expect(selectPanel.mock.invocationCallOrder[0]).toBeLessThan(openWorkspace.mock.invocationCallOrder[0]!)
})
