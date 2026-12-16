/**
 * Agent activity logs for the operations console: projects committed session
 * events of the console-managed agents (plus the inner delegation targets) into
 * filterable paged rows, served through the `aiopsLogs` Remote namespace.
 *
 * @module @deepseek-ai/dsh-aiops-log-controller
 */

import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-aiops-agent-controller'
import { z as zod } from 'zod'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-workspace'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { effectiveAgentPreset, eventToLogRow, pairToolCall, sessionToLogRows, toolCallFacts } from './projection.ts'
import type { AiopsDiagnosisArchiveRequest, AiopsDiagnosisEvaluationRequest, AiopsDiagnosisOverview, AiopsLogDetail, AiopsLogPage, AiopsLogQuery, AiopsLogRow, AiopsLogRowDraft } from './types.ts'

export type * from './types.ts'

/** Deployment choices for the agent-activity log projection. */
export interface Config {
  /** Newest sessions inspected per query per preset set. */
  maxSessions: number
  /** Inner delegation targets whose sessions also feed the log view. */
  innerPresetIds: string[]
}

/** Validated deployment choices. */
export const Config = z.object({
  maxSessions: z.number().min(1).max(500).default(30),
  innerPresetIds: z.array(z.string().min(1)).default(['sys-agent', 'hpc-agent']),
})

const querySchema = zod.object({
  keyword: zod.string().trim().optional(),
  kind: zod.union([zod.literal('run'), zod.literal('model'), zod.literal('tool'), zod.literal('decision')]).optional(),
  fromMs: zod.number().int().nonnegative().optional(),
  toMs: zod.number().int().nonnegative().optional(),
  page: zod.number().int().min(1),
  pageSize: zod.number().int().min(1).max(200),
})

const evaluationSchema = zod.object({
  rating: zod.enum(['accurate', 'inaccurate']),
  note: zod.string().trim().max(2000).optional(),
})

const detailSchema = zod.object({
  sessionId: zod.string().min(1),
  seq: zod.number().int().min(1),
})

function invalid(field: string, message: string): RemoteError {
  return new RemoteError('aiops-logs/invalid', message, { field })
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Agent-activity log query owner for the operations console. */
    aiopsLogController: AiopsLogController
  }
}

/**
 * Host owner of the `aiopsLogs` namespace. Reads are computed from the durable
 * session logs on every query — no shadow store to drift; the console's
 * "详情" opens the owning session's trace rather than a second log copy.
 */
export class AiopsLogController extends TypertRemoteService {
  static readonly inject = ['sessionQuery', 'aiopsAgentController', 'agentPresets', 'sessions', 'workspaceRegistry', 'sessionPersistence']

  private readonly config: Config

  constructor(owner: Context, config?: Config) {
    super(owner, 'aiopsLogController', { namespace: 'aiopsLogs' })
    // Direct construction (tests) and config-less entries both skip loader validation; resolve defaults here.
    const [resolved] = z.resolve(config ?? {}, Config, {}) as [Config]
    this.config = resolved
  }

  /**
   * Query agent activity rows of the console-managed agents and inner delegation targets.
   * @param input - keyword/category/time filters plus paging.
   * @returns the filtered page with its pre-paging total.
   */
  @Remote('query')
  async query(input: AiopsLogQuery): Promise<AiopsLogPage> {
    const parsed = querySchema.safeParse(input)
    if (!parsed.success) throw invalid('input', `查询参数无效：${parsed.error.issues[0]?.message ?? 'unknown'}`)
    const presets = new Set([...await this.ctx.aiopsAgentController.managedPresetIds(), ...this.config.innerPresetIds])
    const names = await this.agentNames()
    // 不按 header 预筛：空白会话经 agent-preset/selected 事件后才归属预设，header 可能为空。
    const candidates = (await this.ctx.sessionQuery.listSessions()).slice(0, this.config.maxSessions)
    const projections = await this.ctx.sessionQuery.projectSessions(
      candidates.map(record => record.header.id),
      (source) => {
        const preset = effectiveAgentPreset(source.header.agentPreset, source.events)
        if (preset === undefined || !presets.has(preset)) return []
        return sessionToLogRows(source.header.id, source.events).map(projection => ({
          draft: projection.row,
          search: projection.search,
          agentId: preset,
        }))
      },
    )
    const rows: Array<{ draft: AiopsLogRowDraft; search: string; agentId: string }> = []
    for (const result of projections) {
      if (result.status === 'rejected') {
        const reason = result.reason
        this.ctx.logger.warn(`aiops-logs: session ${result.sessionId} unreadable, skipped: ${reason instanceof Error ? reason.message : String(reason)}`)
        continue
      }
      rows.push(...result.value)
    }
    const keyword = parsed.data.keyword?.toLowerCase()
    const filtered = rows
      .filter(entry => parsed.data.kind === undefined || entry.draft.kind === parsed.data.kind)
      .filter(entry => parsed.data.fromMs === undefined || entry.draft.time >= parsed.data.fromMs)
      .filter(entry => parsed.data.toMs === undefined || entry.draft.time <= parsed.data.toMs)
      .filter(entry => keyword === undefined || keyword === '' || entry.search.toLowerCase().includes(keyword))
      .sort((a, b) => b.draft.time - a.draft.time)
      .map((entry): AiopsLogRow => ({ ...entry.draft, agent: names.get(entry.agentId) ?? entry.agentId }))
    const start = (parsed.data.page - 1) * parsed.data.pageSize
    return {
      total: filtered.length,
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
      rows: filtered.slice(start, start + parsed.data.pageSize),
    }
  }

  /** Preset id to display-name map from the registry; unknown ids render as-is. */
  private async agentNames(): Promise<Map<string, string>> {
    const names = new Map<string, string>()
    for (const preset of await this.ctx.agentPresets.list()) {
      names.set(preset.id, preset.name ?? preset.id)
    }
    return names
  }

  /**
   * Read one row's full committed event payload for the in-place detail view and per-row export.
   * @param input - owning session id and event seq.
   * @returns the projected row beside the raw event data.
   */
  @Remote('detail')
  async detail(input: { readonly sessionId: string; readonly seq: number }): Promise<AiopsLogDetail> {
    const parsed = detailSchema.safeParse(input)
    if (!parsed.success) throw invalid('input', `详情参数无效：${parsed.error.issues[0]?.message ?? 'unknown'}`)
    const snapshot = await this.ctx.sessionQuery.readSession(SessionId(parsed.data.sessionId))
    const tools = toolCallFacts()
    let target
    for (const event of snapshot.events) {
      if (event.type === 'tool/call') {
        pairToolCall(tools, event)
        continue
      }
      if (event.seq === parsed.data.seq) target = event
    }
    if (target === undefined) {
      throw new RemoteError('aiops-logs/invalid', `事件不存在：${parsed.data.sessionId}#${parsed.data.seq}`, { field: 'seq' })
    }
    const projection = eventToLogRow(parsed.data.sessionId, target, tools)
    if (projection === undefined) {
      throw new RemoteError('aiops-logs/invalid', `事件 ${parsed.data.seq} 不投影为日志行`, { field: 'seq' })
    }
    // Durable event data is JSON by construction; the round-trip also drops undefined members.
    const data = JSON.parse(JSON.stringify(target.data)) as JsonValue
    const preset = effectiveAgentPreset(snapshot.session.agentPreset, snapshot.events)
    const agent = preset === undefined ? '未知智能体' : ((await this.agentNames()).get(preset) ?? preset)
    return { row: { ...projection.row, agent }, data, eventType: target.type }
  }

  /**
   * Store a human judgment without resuming a diagnosis runtime.
   * @param input Session identifier, accuracy judgment, and optional note.
   * @returns Confirmation after the evaluation has been durably stored.
   */
  @Remote({ name: 'evaluate', resources: { session: (input: AiopsDiagnosisEvaluationRequest) => input.sessionId } })
  async evaluate(input: AiopsDiagnosisEvaluationRequest): Promise<{ evaluated: true; evaluatedAt: number }> {
    const parsed = evaluationSchema.safeParse(input)
    if (!parsed.success) throw invalid('input', 'Invalid diagnosis evaluation')
    return this.writeDiagnosis(input.sessionId, async (session) => {
      const evaluatedAt = Date.now()
      session.append('aiops/diagnosis-evaluation', {
        rating: parsed.data.rating, evaluatedAt,
        ...(parsed.data.note === undefined ? {} : { note: parsed.data.note }),
      })
      return { evaluated: true, evaluatedAt }
    })
  }

  /**
   * Archive inactive work and durably record its human accuracy judgment.
   * @param input Session identifier and human judgment; active work must be stopped first.
   * @returns Durable archive timestamp, preserved when an archive request is repeated.
   */
  @Remote({ name: 'archive', resources: { session: (input: AiopsDiagnosisArchiveRequest) => input.sessionId } })
  async archive(input: AiopsDiagnosisArchiveRequest): Promise<{ archived: true; archivedAt: number }> {
    const parsed = evaluationSchema.safeParse(input)
    if (!parsed.success) throw invalid('input', 'Invalid diagnosis evaluation')
    if (input.stopActivity === true) throw invalid('stopActivity', 'Stop the diagnosis before evaluating and archiving it')
    return this.writeDiagnosis(input.sessionId, async (session) => {
      if (this.ctx.workspaceRegistry.archivedSessionIds.includes(session.id)) {
        const previous = session.snapshotEvents().findLast(event => event.type === 'aiops/diagnosis-archived')
        if (previous?.type === 'aiops/diagnosis-archived') return { archived: true, archivedAt: previous.data.archivedAt }
      }
      await this.ctx.workspaceRegistry.archiveSession(session.id)
      const archivedAt = Date.now()
      session.append('aiops/diagnosis-evaluation', {
        rating: parsed.data.rating, evaluatedAt: archivedAt,
        ...(parsed.data.note === undefined ? {} : { note: parsed.data.note }),
      })
      session.append('aiops/diagnosis-archived', { archivedAt })
      return { archived: true, archivedAt }
    })
  }

  private async writeDiagnosis<T>(sessionId: SessionId, operation: (session: Session) => Promise<T>): Promise<T> {
    const live = this.ctx.sessions.get(sessionId)
    if (live !== undefined) {
      const result = await operation(live)
      if (!await this.ctx.sessions.flush(live)) throw invalid('sessionId', 'Durable session storage is unavailable')
      return result
    }
    await using handle = await this.ctx.sessionPersistence.open(sessionId, 'write')
    const stored = await handle.read()
    const session = Session.create(sessionId, stored.events, handle.header, handle.inheritedEventCount)
    const offset = stored.events.length
    const result = await operation(session)
    await handle.append(session.snapshotEvents().slice(offset))
    await handle.flush()
    return result
  }

  /**
   * Summarize archived managed diagnoses using human evaluations and first-turn-to-archive durations.
   * @returns Counts and averages; rates and durations are null when no eligible samples exist.
   */
  @Remote('overview')
  async overview(): Promise<AiopsDiagnosisOverview> {
    const presets = new Set([...await this.ctx.aiopsAgentController.managedPresetIds(), ...this.config.innerPresetIds])
    const archivedIds = new Set(this.ctx.workspaceRegistry.archivedSessionIds)
    const candidates = (await this.ctx.sessionQuery.listSessions()).filter(record => archivedIds.has(record.header.id))
    const snapshots = await Promise.all(candidates.map(async (record) => {
      try { return { record, snapshot: await this.ctx.sessionQuery.readSession(record.header.id) } } catch { return undefined }
    }))
    let archivedSessions = 0
    let evaluatedSessions = 0
    let accurateSessions = 0
    let durationTotal = 0
    let durationCount = 0
    for (const entry of snapshots) {
      if (entry === undefined) continue
      if (!this.ctx.workspaceRegistry.archivedSessionIds.includes(entry.record.header.id)) continue
      const preset = effectiveAgentPreset(entry.record.header.agentPreset, entry.snapshot.events)
      if (preset === undefined || !presets.has(preset)) continue
      let archivedAt: number | undefined
      let startedAt: number | undefined
      let evaluation: { rating: 'accurate' | 'inaccurate'; evaluatedAt: number } | undefined
      for (const event of entry.snapshot.events) {
        if (event.seq < entry.snapshot.inheritedEventCount) continue
        if (event.type === 'turn/start' && startedAt === undefined) startedAt = event.time
        if (event.type === 'aiops/diagnosis-evaluation') evaluation = event.data
        if (event.type === 'aiops/diagnosis-archived') archivedAt = event.data.archivedAt
      }
      if (archivedAt === undefined) continue
      archivedSessions++
      if (evaluation !== undefined) {
        evaluatedSessions++
        if (evaluation.rating === 'accurate') accurateSessions++
      }
      if (startedAt !== undefined && archivedAt >= startedAt) {
        durationTotal += archivedAt - startedAt
        durationCount++
      }
    }
    return {
      archivedSessions, evaluatedSessions, accurateSessions,
      averageDurationMs: durationCount === 0 ? null : Math.round(durationTotal / durationCount),
      accuracyRate: evaluatedSessions === 0 ? null : accurateSessions / evaluatedSessions,
    }
  }


}

export default AiopsLogController
