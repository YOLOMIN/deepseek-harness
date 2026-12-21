// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type {} from '@deepseek-ai/dsh-aiops-agent-controller/remote'
import type {} from '@deepseek-ai/dsh-aiops-log-controller/remote'
import type {} from '@deepseek-ai/dsh-aiops-mcp-controller/remote'
import { apply } from '../src/client/index.ts'
import { AuthenticatedConsole } from '../src/client/AuthenticatedConsole.tsx'
import { AiopsConsolePage } from '../src/client/AiopsConsolePage.tsx'

type Props = ComponentProps<typeof AiopsConsolePage>

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.__DSH_PLATFORM_AUTH_ORIGIN__ })

function faces() {
  const listAgents = vi.fn(async () => [])
  const props = {
    agents: {
      listAgents, createAgent: vi.fn(), updateAgent: vi.fn(),
      removeAgent: vi.fn(), openAgentSession: vi.fn(),
    },
    logs: {} as Props['logs'], memory: {} as Props['memory'],
    skills: {} as Props['skills'], mcp: {} as Props['mcp'], rag: {} as Props['rag'],
  }
  return { props, listAgents }
}

it('does not trust a forged browser administrator account', () => {
  localStorage.setItem('aiops.account', JSON.stringify({ name: 'sysadm', role: 1 }))
  const { props, listAgents } = faces()
  render(<AiopsConsolePage {...props} useRemoteAccess={() => false} />)
  expect(screen.getByText('无管理权限')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '智能体管理' })).toBeNull()
  expect(listAgents).not.toHaveBeenCalled()
})

it('uses server grants without requiring a browser account cache', async () => {
  const { props, listAgents } = faces()
  render(<AiopsConsolePage {...props} useRemoteAccess={action => action === 'aiopsAgents/list'} />)
  expect(screen.getByRole('button', { name: '智能体管理' })).toBeTruthy()
  for (const name of ['RAG 管理', 'skills 管理', '日志管理', '记忆管理', 'MCP 接口管理']) {
    expect(screen.queryByRole('button', { name })).toBeNull()
  }
  await waitFor(() => { expect(listAgents).toHaveBeenCalledOnce() })
})

it('withdraws the active management tab when the server revokes access', async () => {
  const { props, listAgents } = faces()
  const view = render(<AiopsConsolePage {...props} useRemoteAccess={action => action === 'aiopsAgents/list'} />)
  await waitFor(() => { expect(listAgents).toHaveBeenCalledOnce() })
  view.rerender(<AiopsConsolePage {...props} useRemoteAccess={() => false} />)
  expect(screen.getByText('无管理权限')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '智能体管理' })).toBeNull()
  expect(listAgents).toHaveBeenCalledOnce()
})

it('keeps console data callbacks stable across slot renders', () => {
  const contributions = new Map<string, { inject?: () => object }>()
  const ctx = {
    effect: (effect: () => unknown) => effect(),
    locale: { register: vi.fn(), bind: () => (key: string) => key },
    layout: {},
    slots: {
      inject: (_name: string, register: () => unknown) => register(),
      register: (options: { name: string; inject?: () => object }) => { contributions.set(options.name, options) },
    },
  }
  apply(ctx as never)
  const inject = contributions.get('main')?.inject
  expect(inject).toBeDefined()
  const first = inject!()
  expect(inject!()).toBe(first)
  expect(Object.keys(first)).toEqual(['agents', 'logs', 'memory', 'skills', 'mcp', 'rag'])
})


it('does not mount management data without a verified platform identity', async () => {
  window.__DSH_PLATFORM_AUTH_ORIGIN__ = 'http://gateway.example'
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
  const { props, listAgents } = faces()
  render(<AuthenticatedConsole {...props} useRemoteAccess={() => true} />)
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  expect(screen.getByRole('status').textContent).toContain('请先')
  expect(listAgents).not.toHaveBeenCalled()
})

it('unmounts management contents after platform identity expires', async () => {
  window.__DSH_PLATFORM_AUTH_ORIGIN__ = 'http://gateway.example'
  let authorized = true
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: authorized, json: async () => ({ result: { ok: authorized } }) })))
  const { props, listAgents } = faces()
  render(<AuthenticatedConsole {...props} useRemoteAccess={action => action === 'aiopsAgents/list'} />)
  await waitFor(() => expect(listAgents).toHaveBeenCalledOnce())
  expect(screen.getByRole('button', { name: '智能体管理' })).toBeTruthy()
  authorized = false
  await act(async () => { window.dispatchEvent(new Event('focus')) })
  await waitFor(() => expect(screen.queryByRole('button', { name: '智能体管理' })).toBeNull())
  expect(screen.getByRole('status').textContent).toContain('请先')
  expect(listAgents).toHaveBeenCalledOnce()
})

it('keeps RAG recall as an accessible settings row without the retrieval tester', async () => {
  const { props } = faces()
  const saveSettings = vi.fn(async () => {})
  props.rag = {
    listBases: vi.fn(async () => ({ total: 0, page: 1, pageSize: 6, rows: [] })),
    getPlatformInfo: vi.fn(async () => ({ label: 'KBMatrix', apiOrigin: 'http://rag.test' })),
    getSettings: vi.fn(async () => ({ recallEnabled: true })),
    saveSettings,
  } as unknown as Props['rag']
  render(<AiopsConsolePage {...props} useRemoteAccess={action => String(action) === 'aiopsRag/listBases'} />)
  const toggle = await screen.findByRole('button', { name: /知识召回注入推理链路/ })
  expect(screen.queryByText('检索测试')).toBeNull()
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  await waitFor(() => expect(saveSettings).toHaveBeenCalledWith({ recallEnabled: false }))
})

it('shows when an MCP connection is waiting for a real user session', async () => {
  const { props } = faces()
  const row = {
    name: 'ks-scmms-ops', description: '运维平台', version: '1.1.0',
    transport: 'streamable-http', url: 'http://platform.test/mcp', connected: false, pendingUser: true,
  }
  props.mcp = {
    listServers: vi.fn(async () => ({ total: 1, page: 1, pageSize: 8, rows: [row], connectedCount: 0 })),
    getSettings: vi.fn(async () => ({ autoInvoke: true })),
  } as unknown as Props['mcp']
  render(<AiopsConsolePage {...props} useRemoteAccess={action => action === 'aiopsMcp/list'} />)
  expect(await screen.findByText('等待用户验证')).toBeTruthy()
  expect(screen.queryByText('握手失败：HTTP 401（请检查对接 Token）')).toBeNull()
})

it('configures only registry read settings without global or console credentials', async () => {
  const { props } = faces()
  const testSettings = vi.fn(async () => ({ serverCount: 1, message: '连接成功' }))
  props.mcp = {
    listServers: vi.fn(async () => ({ total: 0, page: 1, pageSize: 8, rows: [], connectedCount: 0 })),
    getSettings: vi.fn(async () => ({
      registryOrigin: 'http://registry.test:9080', namespaceId: 'public', autoInvoke: true,
    })),
    testSettings,
  } as unknown as Props['mcp']
  render(<AiopsConsolePage {...props} useRemoteAccess={action => action === 'aiopsMcp/list'} />)
  fireEvent.click(await screen.findByRole('button', { name: '注册中心配置' }))
  const origin = await screen.findByPlaceholderText('http://registry.example.test:9080')
  expect(screen.queryByText(/MCP 对接 Token/)).toBeNull()
  expect(screen.queryByText(/高级配置/)).toBeNull()
  fireEvent.change(origin, { target: { value: 'http://192.168.32.114:9080' } })
  fireEvent.click(screen.getByRole('button', { name: '测试连接' }))
  await waitFor(() => expect(testSettings).toHaveBeenCalledWith({
    registryOrigin: 'http://192.168.32.114:9080', namespaceId: 'public', autoInvoke: true,
  }))
})

it('keeps MCP invocation guidance inside the explanation tooltip', async () => {
  const { props } = faces()
  props.mcp = {
    query: vi.fn(async () => ({ total: 0, page: 1, pageSize: 10, rows: [], connectedCount: 0 })),
    getSettings: vi.fn(async () => ({ autoInvoke: true })),
  } as unknown as Props['mcp']
  render(<AiopsConsolePage {...props} useRemoteAccess={action => action === 'aiopsMcp/list'} />)
  const guidance = await screen.findByText(/运维 Copilot 与 DSH 会话统一使用此处启用的 MCP 服务/)
  expect(guidance.getAttribute('role')).toBe('tooltip')
  expect(guidance.parentElement?.textContent).toContain('说明')
  expect(guidance.textContent).toContain('需要审批的操作仍由平台审批')
  expect(screen.queryByRole('button', { name: '添加 MCP Server' })).toBeNull()
})

it('uses the shared geometry shell for every console tab', () => {
  const { props } = faces()
  props.logs = {
    diagnosisOverview: vi.fn(async () => ({
      archivedSessions: 0, evaluatedSessions: 0, accurateSessions: 0,
      averageDurationMs: null, accuracyRate: null,
    })),
  } as unknown as Props['logs']
  const view = render(<AiopsConsolePage {...props} useRemoteAccess={action => action === 'aiopsLogs/query'} />)
  const shell = view.container.firstElementChild
  expect(shell?.className).toContain('consolePage')
})

it('closes a long MCP server detail with the platform dialog controls', async () => {
  const { props } = faces()
  const row = { name: 'ks-scmms-ops', description: '运维平台', version: '1.1.0', transport: 'streamable-http', url: 'http://platform.test/mcp', connected: true }
  props.mcp = {
    listServers: vi.fn(async () => ({ total: 1, page: 1, pageSize: 8, rows: [row], connectedCount: 1 })),
    getSettings: vi.fn(async () => ({ autoInvoke: true })),
    getServerDetail: vi.fn(async () => ({
      row,
      tools: Array.from({ length: 19 }, (_, index) => ({ name: `tool-${index}`, description: '只读工具说明' })),
    })),
  } as unknown as Props['mcp']
  render(<AiopsConsolePage {...props} useRemoteAccess={action => action === 'aiopsMcp/list' || action === 'aiopsMcp/detail'} />)
  fireEvent.click(await screen.findByRole('button', { name: '详情' }))
  await screen.findByText('MCP Server 详情')
  expect(screen.getByRole('dialog', { name: 'MCP Server 详情' })).toBeTruthy()
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => { expect(screen.queryByRole('dialog', { name: 'MCP Server 详情' })).toBeNull() })
})


it('keeps setup and platform login available without mounting management data', () => {
  window.__DSH_PLATFORM_LINKS__ = [{ name: 'Test platform', loginUrl: 'https://platform.test/api/login' }]
  const { props, listAgents } = faces()
  render(<AuthenticatedConsole {...props} useRemoteAccess={() => false} />)
  expect(screen.getByRole('link', { name: '平台对接配置' }).getAttribute('href')).toBe('/platform-setup')
  expect(screen.getByRole('link', { name: /Test platform/ }).getAttribute('href')).toBe('https://platform.test')
  expect(listAgents).not.toHaveBeenCalled()
  delete window.__DSH_PLATFORM_LINKS__
})
