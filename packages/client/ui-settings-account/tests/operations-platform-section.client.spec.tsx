// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi, type Mock } from 'vitest'
import type { GlobalStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import { DEFAULT_OPERATIONS_PLATFORMS, type OperationsPlatformsConfig } from '../src/operations-platform.ts'
import type { AccountSectionInjected } from '../src/client/AccountSection.tsx'
import { OperationsPlatformSection } from '../src/client/OperationsPlatformSection.tsx'
import { en, type AccountKey } from '../src/client/locales.ts'
import type { ThemeSnapshot } from '@deepseek-ai/dsh-client-ui-theme/client'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const themeSnapshot = {
  preference: 'light', fontSizes: { text: 14, code: 11, terminal: 13 }, fontFamilies: { text: '', code: '', terminal: '' },
  active: { id: 'light', colorScheme: 'light', tokens: {} }, themes: [], revision: 0,
} as ThemeSnapshot

function mount(
  value: OperationsPlatformsConfig,
  savePlatforms: Mock<(value: OperationsPlatformsConfig) => Promise<boolean>> = vi.fn(async () => true),
) {
  const operations = {
    savePlatforms,
    hooks: {
      account: {
        getSnapshot: () => ({ view: undefined, details: undefined, avatar: undefined, failed: false }),
        subscribe: () => () => {},
      },
      theme: { getSnapshot: () => themeSnapshot, subscribe: () => () => {} },
      platforms: {
        getSnapshot: () => ({
          status: 'ready' as const, base: undefined, user: undefined, revision: 1, writable: true,
          value: { operationsPlatformsJson: JSON.stringify(value.operationsPlatforms), defaultPlatformId: value.defaultPlatformId },
        }),
        subscribe: () => () => {},
      },
    },
    refreshAccount: vi.fn(async () => {}),
    contactUs: vi.fn(), showLogin: vi.fn(), setOnboarding: vi.fn(),
    bonusNoticeShown: vi.fn(), bonusNoticeDismissed: vi.fn(),
    avatarFailed: vi.fn(), hasRunningAccountTasks: vi.fn(async () => false),
    start: vi.fn(async () => {}), cancel: vi.fn(async () => {}), signOut: vi.fn(async () => {}),
  } as AccountSectionInjected
  render(<OperationsPlatformSection {...({} as GlobalStandardProps)} {...operations}
    usePlatforms={selector => selector(operations.hooks.platforms.getSnapshot())} t={key => en[key as AccountKey]} />)
  return { savePlatforms }
}

it('adds a platform, selects it as default, and saves the complete list', async () => {
  const { savePlatforms } = mount(DEFAULT_OPERATIONS_PLATFORMS)
  fireEvent.click(screen.getByRole('button', { name: en.operationsAdd }))
  fireEvent.change(screen.getAllByLabelText(en.operationsName)[1]!, { target: { value: 'Second Platform' } })
  fireEvent.change(screen.getAllByLabelText(en.operationsLoginUrl)[1]!, { target: { value: 'https://second.example/login' } })
  fireEvent.click(screen.getAllByRole('radio', { name: en.operationsDefault })[1]!)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.operationsSave })) })
  expect(savePlatforms).toHaveBeenCalledOnce()
  const saved = savePlatforms.mock.calls[0]![0]
  expect(saved.operationsPlatforms).toHaveLength(2)
  expect(saved.operationsPlatforms[1]).toMatchObject({ name: 'Second Platform', loginUrl: 'https://second.example/login' })
  expect(saved.defaultPlatformId).toBe(saved.operationsPlatforms[1]!.id)
  expect(screen.getByRole('alert').textContent).toBe(en.operationsSaved)
})

it('checks platform health and reports a refused save', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 0 }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  const configured = {
    ...DEFAULT_OPERATIONS_PLATFORMS,
    operationsPlatforms: [{ ...DEFAULT_OPERATIONS_PLATFORMS.operationsPlatforms[0]!, authToken: 'platform-token' }],
  }
  const { savePlatforms } = mount(configured, vi.fn(async () => false))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.operationsCheck })) })
  expect(screen.getByRole('status').textContent).toBe(en.operationsCheckOk)
  expect(fetchMock).toHaveBeenCalledWith('/api/platform-proxy/health', expect.objectContaining({
    method: 'POST', body: expect.not.stringContaining('platform-token'),
  }))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.operationsSave })) })
  expect(savePlatforms).toHaveBeenCalledOnce()
  expect(screen.getByRole('alert').textContent).toBe(en.operationsSaveFailed)
})


it('checks health without a token and reports an upstream failure', async () => {
  const fetchMock = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response(JSON.stringify({ status: -1 }), { status: 502 }))
  vi.stubGlobal('fetch', fetchMock)
  mount(DEFAULT_OPERATIONS_PLATFORMS)
  const button = screen.getByRole('button', { name: en.operationsCheck })
  expect(button).toHaveProperty('disabled', false)
  await act(async () => { fireEvent.click(button) })
  expect(fetchMock).toHaveBeenCalledOnce()
  const init = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined
  expect(JSON.parse(String(init?.body))).not.toHaveProperty('token')
  expect(screen.getByRole('status').textContent).toBe(en.operationsCheckFailed)
})

it('saves platform-specific inbound routing, workspace, accounts and agent presets', async () => {
  const { savePlatforms } = mount(DEFAULT_OPERATIONS_PLATFORMS)
  fireEvent.change(screen.getByLabelText(en.operationsInboundToken), { target: { value: 'scmms-inbound' } })
  fireEvent.change(screen.getByLabelText(en.operationsWorkspace), { target: { value: 'SCMMS Operations' } })
  fireEvent.change(screen.getByLabelText(en.operationsAccounts), { target: { value: 'sysadm, agentadm' } })
  fireEvent.change(screen.getByLabelText(en.operationsAgentPresets), { target: { value: 'ops-agent, forecast-agent' } })
  fireEvent.change(screen.getByLabelText(en.operationsManagementUser), { target: { value: 'agentadm' } })
  fireEvent.click(screen.getByLabelText(en.operationsEnabled))
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: en.operationsSave })) })
  expect(savePlatforms.mock.calls[0]?.[0].operationsPlatforms[0]).toMatchObject({
    inboundToken: 'scmms-inbound', workspaceName: 'SCMMS Operations',
    accounts: ['sysadm', 'agentadm'], agentPresets: ['ops-agent', 'forecast-agent'], managementUser: 'agentadm', enabled: false,
  })
})
