import { describe, expect, it, vi } from 'vitest'
import { SESSION_FORMAT_VERSION, Session, SessionId } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader } from '@deepseek-ai/dsh-session'
import type { LogicalProjectionResult, LogicalSessionSource, SessionLogSnapshot, SessionRecord } from '@deepseek-ai/dsh-session-query'
import { Context } from '@deepseek-ai/cordis'
import AiopsLogController from '../src/index.ts'
import { sessionToLogRows } from '../src/projection.ts'

function headerOf(id: string, agentPreset?: string): SessionHeader {
  return {
    version: SESSION_FORMAT_VERSION,
    id: SessionId(id),
    createdAt: 1,
    isSeeded: false,
    ...agentPreset === undefined ? {} : { agentPreset },
  }
}

function eventsOf(specs: Array<SessionEvent['type']>): SessionEvent[] {
  return specs.map((type, index) => {
    const base = { type, seq: index + 1, time: 1000 + index * 1000, ignorable: true }
    switch (type) {
      case 'turn/start':
        return { ...base, data: { turn: 1 } } as SessionEvent
      case 'user/message':
        return ({ ...base, data: { message: { id: 'u1', content: [], source: { kind: 'test' } } } }) as never
      case 'tool/call':
        return { ...base, data: { turn: 1, step: 1, callId: 'c1', name: 'metric-query', arguments: '{}' } } as never
      case 'assistant/message':
        return {
          ...base,
          data: {
            turn: 1, step: 1,
            message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: '根因是 ToR 端口误码率过高' }] },
            stream: [],
          },
        } as never
      case 'tool/result':
        return {
          ...base,
          data: { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'c1', content: [], source: { kind: 'test' } } },
        } as never
      case 'turn/end':
        return { ...base, data: { turn: 1, reason: { kind: 'completed' } } } as never
      case 'agent-preset/selected':
        return { ...base, data: { agentPreset: 'ops-agent' } } as never
      default:
        throw new Error(`fixture does not model ${type}`)
    }
  })
}

function queryFixture(sessions: Array<{ id: string; preset?: string; events: SessionEvent[] }>) {
  const ctx = new Context()
  ctx.provide('aiopsAgentController', { managedPresetIds: () => Promise.resolve(['ops-agent']) } as never)
  ctx.provide('agentPresets', {
    list: () => Promise.resolve([
      { id: 'ops-agent', name: '运维智能体' },
      { id: 'sys-agent', name: '系统智能体' },
    ]),
  } as never)
  const records: SessionRecord[] = sessions.map(session => ({
    header: headerOf(session.id, session.preset),
    live: false,
    persisted: true,
  }))
  ctx.provide('sessionQuery', {
    listSessions: () => Promise.resolve(records),
    projectSessions: <Value>(
      sessionIds: readonly SessionId[],
      project: (source: LogicalSessionSource) => Value,
    ) => Promise.resolve(sessionIds.map((sessionId): LogicalProjectionResult<Value> => {
      const found = sessions.find(session => SessionId(session.id) === sessionId)
      if (found === undefined) return { sessionId, status: 'rejected', reason: new Error('unknown session') }
      try {
        return {
          sessionId,
          status: 'fulfilled',
          value: project({ header: headerOf(found.id, found.preset), events: found.events }),
        }
      } catch (reason: unknown) {
        return { sessionId, status: 'rejected', reason }
      }
    })),
    readSession: (sessionId: SessionId) => {
      const found = sessions.find(session => SessionId(session.id) === sessionId)
      if (found === undefined) return Promise.reject(new Error('unknown session'))
      const snapshot: SessionLogSnapshot = {
        session: headerOf(found.id, found.preset),
        inheritedEventCount: 0 as never,
        events: found.events,
      }
      return Promise.resolve(snapshot)
    },
  } as never)
  const controller = new AiopsLogController(ctx)
  return { ctx, controller }
}

describe('sessionToLogRows', () => {
  it('projects turn boundaries, model output, and tool results with call pairing', () => {
    const events = eventsOf(['turn/start', 'user/message', 'assistant/message', 'tool/call', 'tool/result', 'turn/end'])
    const rows = sessionToLogRows('s1', events)
    expect(rows.map(entry => entry.row.kind)).toEqual(['run', 'model', 'tool', 'decision'])
    expect(rows[2]?.row.summary).toBe('工具 metric-query 调用完成')
    expect(rows[1]?.row.summary).toContain('根因是 ToR 端口误码率过高')
    expect(rows[1]?.search).toContain('根因是 ToR 端口误码率过高')
  })

  it('matches keywords against the full untruncated text, not the excerpt', () => {
    const longText = `${'前言 '.repeat(40)}误码率超标`
    const events = eventsOf(['assistant/message'])
    const message = events[0]
    if (message === undefined) throw new Error('fixture expects an assistant/message event')
    ;(message.data as { message: { content: { type: string; text: string }[] } }).message.content = [{ type: 'text', text: longText }]
    const rows = sessionToLogRows('s1', events)
    expect(rows[0]?.row.summary).not.toContain('误码率超标')
    expect(rows[0]?.search).toContain('误码率超标')
  })

  it('marks failed tool results and interrupted model output as warnings', () => {
    const failed = eventsOf(['tool/call', 'tool/result'])
    const result = failed[1]
    if (result === undefined) throw new Error('fixture expects a tool/result event')
    ;(result.data as { message: { isError?: boolean } }).message.isError = true
    const rows = sessionToLogRows('s1', failed)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.row).toMatchObject({ level: 'warn', kind: 'tool' })
    expect(rows[0]?.row.summary).toContain('失败')
  })
})

describe('AiopsLogController.query', () => {
  const base = { page: 1, pageSize: 50 }

  it('projects rows only from managed and inner presets, newest first', async () => {
    const { controller } = queryFixture([
      { id: 's-ops', preset: 'ops-agent', events: eventsOf(['turn/start', 'assistant/message', 'turn/end']) },
      { id: 's-inner', preset: 'sys-agent', events: eventsOf(['turn/start']) },
      { id: 's-other', preset: 'standard', events: eventsOf(['turn/start']) },
      { id: 's-none', events: eventsOf(['turn/start']) },
    ])
    const page = await controller.query(base)
    expect(page.total).toBe(4)
    expect(page.rows.map(row => row.sessionId).sort()).toEqual(['s-inner', 's-ops', 's-ops', 's-ops'])
    expect(page.rows.find(row => row.sessionId === 's-inner')?.agent).toBe('系统智能体')
    expect(page.rows.find(row => row.sessionId === 's-ops')?.agent).toBe('运维智能体')
  })

  it('uses one batch projection instead of rereading every session separately', async () => {
    const { ctx, controller } = queryFixture([
      { id: 's-ops', preset: 'ops-agent', events: eventsOf(['turn/start', 'turn/end']) },
      { id: 's-inner', preset: 'sys-agent', events: eventsOf(['turn/start']) },
    ])
    const readSession = vi.spyOn(ctx.sessionQuery, 'readSession')
    const projectSessions = vi.spyOn(ctx.sessionQuery, 'projectSessions')
    await controller.query(base)
    expect(projectSessions).toHaveBeenCalledOnce()
    expect(projectSessions.mock.calls[0]?.[0]).toEqual([SessionId('s-ops'), SessionId('s-inner')])
    expect(readSession).not.toHaveBeenCalled()
  })

  it('adopts the agent preset recorded by the session events when the header has none', async () => {
    const { controller } = queryFixture([
      { id: 's-late', events: eventsOf(['turn/start', 'agent-preset/selected', 'turn/end']) },
    ])
    const page = await controller.query(base)
    expect(page.total).toBe(2)
    expect(page.rows.every(row => row.agent === '运维智能体')).toBe(true)
  })

  it('filters by keyword, kind, and time bound', async () => {
    const { controller } = queryFixture([
      { id: 's-ops', preset: 'ops-agent', events: eventsOf(['turn/start', 'assistant/message', 'tool/call', 'tool/result', 'turn/end']) },
    ])
    const byKeyword = await controller.query({ ...base, keyword: '误码' })
    expect(byKeyword.rows.map(row => row.kind)).toEqual(['model'])
    const byKind = await controller.query({ ...base, kind: 'tool' })
    expect(byKind.rows.map(row => row.summary)).toEqual(['工具 metric-query 调用完成'])
    const byTime = await controller.query({ ...base, fromMs: 3500 })
    expect(byTime.rows.every(row => row.time >= 3500)).toBe(true)
    expect(byTime.total).toBe(2)
    const byRange = await controller.query({ ...base, fromMs: 1500, toMs: 3500 })
    expect(byRange.rows.every(row => row.time >= 1500 && row.time <= 3500)).toBe(true)
    // 区间内只有 assistant/message（t=2000）；tool/call 不投影为日志行
    expect(byRange.total).toBe(1)
    expect(byRange.rows[0]?.agent).toBe('运维智能体')
  })

  it('pages the filtered rows', async () => {
    const { controller } = queryFixture([
      { id: 's-ops', preset: 'ops-agent', events: eventsOf(['turn/start', 'assistant/message', 'turn/end']) },
    ])
    const first = await controller.query({ page: 1, pageSize: 2 })
    expect(first.total).toBe(3)
    expect(first.rows).toHaveLength(2)
    const second = await controller.query({ page: 2, pageSize: 2 })
    expect(second.rows).toHaveLength(1)
    expect(first.rows[0]?.id).not.toBe(second.rows[0]?.id)
  })

  it('rejects malformed queries at the wire boundary', async () => {
    const { controller } = queryFixture([])
    await expect(controller.query({ page: 0, pageSize: 50 })).rejects.toMatchObject({ code: 'aiops-logs/invalid' })
    await expect(controller.query({ page: 1, pageSize: 500 })).rejects.toMatchObject({ code: 'aiops-logs/invalid' })
  })

  it('returns one row with its full event payload for detail and export', async () => {
    const events = eventsOf(['turn/start', 'tool/call', 'tool/result', 'turn/end'])
    const { controller } = queryFixture([{ id: 's-ops', preset: 'ops-agent', events }])
    const detail = await controller.detail({ sessionId: 's-ops', seq: 3 })
    expect(detail.row).toMatchObject({ kind: 'tool', summary: '工具 metric-query 调用完成' })
    expect(detail.eventType).toBe('tool/result')
    expect(detail.data).toMatchObject({ turn: 1, step: 1 })
  })

  it('rejects detail reads for unknown seq or non-projected events', async () => {
    const events = eventsOf(['turn/start', 'tool/call'])
    const { controller } = queryFixture([{ id: 's-ops', preset: 'ops-agent', events }])
    await expect(controller.detail({ sessionId: 's-ops', seq: 99 })).rejects.toMatchObject({ code: 'aiops-logs/invalid' })
    // tool/call 不投影为日志行
    await expect(controller.detail({ sessionId: 's-ops', seq: 2 })).rejects.toMatchObject({ code: 'aiops-logs/invalid' })
  })
})


describe('diagnosis evaluation and overview', () => {
  it('does not substitute completed turns for human accuracy', async () => {
    const { ctx, controller } = queryFixture([
      { id: 'finished', preset: 'ops-agent', events: eventsOf(['turn/start', 'turn/end']) },
    ])
    ctx.provide('workspaceRegistry', { archivedSessionIds: [] } as never)
    expect(await controller.overview()).toEqual({
      archivedSessions: 0, evaluatedSessions: 0, accurateSessions: 0,
      averageDurationMs: null, accuracyRate: null,
    })
  })

  it('includes old archived sessions beyond the log query limit and excludes restored sessions', async () => {
    const sessions = Array.from({ length: 35 }, (_, i) => {
      const id = `rated-${i}`
      const events: SessionEvent[] = [
        ...eventsOf(['turn/start', 'turn/end']),
        { type: 'aiops/diagnosis-evaluation', seq: 3, time: 5000, data: { rating: i % 2 === 0 ? 'accurate' : 'inaccurate', evaluatedAt: 5000 } } as SessionEvent,
        { type: 'aiops/diagnosis-archived', seq: 4, time: 6000, data: { archivedAt: 6000 } } as SessionEvent,
      ]
      return { id, preset: 'ops-agent', events }
    })
    const { ctx, controller } = queryFixture(sessions)
    ctx.provide('workspaceRegistry', { archivedSessionIds: sessions.slice(1).map(item => SessionId(item.id)) } as never)
    expect(await controller.overview()).toEqual({
      archivedSessions: 34, evaluatedSessions: 34, accurateSessions: 17,
      averageDurationMs: 5000, accuracyRate: 0.5,
    })
  })

  it('reads only archived sessions when computing diagnosis metrics', async () => {
    const archivedEvents: SessionEvent[] = [
      ...eventsOf(['turn/start', 'turn/end']),
      { type: 'aiops/diagnosis-archived', seq: 3, time: 6000, data: { archivedAt: 6000 } } as SessionEvent,
    ]
    const { ctx, controller } = queryFixture([
      { id: 'archived', preset: 'ops-agent', events: archivedEvents },
      { id: 'active', preset: 'ops-agent', events: eventsOf(['turn/start']) },
    ])
    ctx.provide('workspaceRegistry', { archivedSessionIds: [SessionId('archived')] } as never)
    const readSession = vi.spyOn(ctx.sessionQuery, 'readSession')
    await controller.overview()
    expect(readSession.mock.calls.map(([sessionId]) => sessionId)).toEqual([SessionId('archived')])
  })

  it('flushes archive records before returning success', async () => {
    const { ctx, controller } = queryFixture([])
    const calls: string[] = []
    ctx.provide('sessions', { get: () => ({ id: SessionId('rated'), append: (type: string) => { calls.push(type) } }), flush: async () => { calls.push('flush'); return true } } as never)
    ctx.provide('workspaceRegistry', { archivedSessionIds: [], archiveSession: async () => { calls.push('archive') } } as never)
    const session = { id: SessionId('rated'), append: (type: string) => { calls.push(type) } }
    await controller.archive({ sessionId: session.id, rating: 'accurate' })
    expect(calls).toEqual(['archive', 'aiops/diagnosis-evaluation', 'aiops/diagnosis-archived', 'flush'])
  })

  it('does not record an evaluation when an active session refuses archival', async () => {
    const { ctx, controller } = queryFixture([])
    const append = vi.fn()
    ctx.provide('sessions', { get: () => ({ id: SessionId('active'), append }) } as never)
    ctx.provide('workspaceRegistry', { archivedSessionIds: [], archiveSession: async () => { throw new Error('session active') } } as never)
    await expect(controller.archive({ sessionId: SessionId('active'), rating: 'accurate' })).rejects.toThrow('session active')
    expect(append).not.toHaveBeenCalled()
  })

  it('does not report success when the durability checkpoint fails', async () => {
    const { ctx, controller } = queryFixture([])
    ctx.provide('sessions', { get: () => ({ id: SessionId('rated'), append: vi.fn() }), flush: async () => { throw new Error('disk failure') } } as never)
    ctx.provide('workspaceRegistry', { archivedSessionIds: [], archiveSession: async () => undefined } as never)
    await expect(controller.archive({ sessionId: SessionId('rated'), rating: 'accurate' })).rejects.toThrow('disk failure')
  })

  it('validates ratings before changing archive state', async () => {
    const { ctx, controller } = queryFixture([])
    const archiveSession = vi.fn()
    ctx.provide('workspaceRegistry', { archiveSession } as never)
    await expect(controller.archive({ sessionId: SessionId('rated'), rating: 'invalid' } as never)).rejects.toMatchObject({ code: 'aiops-logs/invalid' })
    expect(archiveSession).not.toHaveBeenCalled()
  })
})


describe('diagnosis event durability vocabulary', () => {
  it('replays human evaluation and archive records without creating model messages', () => {
    const original = Session.create(SessionId('diagnosis-roundtrip'))
    original.append('turn/start', { turn: 1 })
    original.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    original.append('aiops/diagnosis-evaluation', { rating: 'inaccurate', evaluatedAt: 5000, note: 'Human review' })
    original.append('aiops/diagnosis-archived', { archivedAt: 6000 })
    const events = structuredClone(original.snapshotEvents())
    const restored = Session.create(SessionId('diagnosis-restored'), events)
    expect(restored.snapshotEvents().slice(0, events.length)).toEqual(events)
    expect(restored.deriveMessages()).toEqual([])
  })
})


describe('cold diagnosis archival', () => {
  it('writes cold history without activating an Agent and closes its writer', async () => {
    const { ctx, controller } = queryFixture([])
    const original = Session.create(SessionId('cold'))
    original.append('turn/start', { turn: 1 })
    original.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    const stored = [...original.snapshotEvents()]
    const flush = vi.fn(async () => undefined)
    const close = vi.fn(async () => undefined)
    const open = vi.fn(async () => ({
      header: original.header,
      inheritedEventCount: 0,
      read: async () => ({ events: stored }),
      append: async (events: SessionEvent[]) => { stored.push(...events) },
      flush,
      [Symbol.asyncDispose]: close,
    }))
    ctx.provide('sessions', { get: () => undefined } as never)
    ctx.provide('sessionPersistence', { open } as never)
    ctx.provide('workspaceRegistry', { archivedSessionIds: [], archiveSession: async () => undefined } as never)
    await controller.archive({ sessionId: original.id, rating: 'inaccurate', note: 'Reviewed' })
    expect(open).toHaveBeenCalledWith(original.id, 'write')
    expect(stored.slice(-2).map(event => event.type)).toEqual(['aiops/diagnosis-evaluation', 'aiops/diagnosis-archived'])
    expect(flush).toHaveBeenCalledOnce()
    expect(close).toHaveBeenCalledOnce()
    expect(Session.create(SessionId('cold-reopened'), stored).deriveMessages()).toEqual([])
  })
})


describe('repeated diagnosis archive', () => {
  it('preserves the original archive time and rating on retry', async () => {
    const { ctx, controller } = queryFixture([])
    const session = Session.create(SessionId('repeat'))
    session.append('aiops/diagnosis-evaluation', { rating: 'accurate', evaluatedAt: 4000 })
    session.append('aiops/diagnosis-archived', { archivedAt: 5000 })
    const before = session.seq
    const archiveSession = vi.fn()
    ctx.provide('sessions', { get: () => session, flush: async () => true } as never)
    ctx.provide('workspaceRegistry', { archivedSessionIds: [session.id], archiveSession } as never)
    expect(await controller.archive({ sessionId: session.id, rating: 'accurate' })).toEqual({ archived: true, archivedAt: 5000 })
    expect(session.seq).toBe(before)
    expect(archiveSession).not.toHaveBeenCalled()
  })
})
