import type {} from '@deepseek-ai/dsh-api-remote-access'
declare module '@deepseek-ai/dsh-typert-protocol' {

  interface PrincipalMap {
    /** External subject admitted by the Gateway Bearer-token contract. */
    'platform-user': { readonly kind: 'platform-user'; readonly uid: number }
  }
}
/** Native diagnosis orchestration with operation-local platform delegation. */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { bindNativeDelegation, type NativeDelegation } from './native-execution.ts'
import type { NativeSessionOwnership } from './native-ownership.ts'

/** Server-owned dependencies for native platform diagnosis. */
export interface NativeSessionExecutionOptions {
  /** Durable non-secret ownership store. */
  readonly owners: NativeSessionOwnership
  /** Only workspace admitted for platform-created conversations. */
  readonly workspaceId: WorkspaceId
  /** Exact executor allow-list, including approved coordination tools. */
  readonly allowedTools: readonly string[]
  readonly allowsManagedTool?: (name: string) => boolean
  /** Verify explicit presets against the server-owned operations registry. */
  readonly allowPreset?: (presetId: string) => Promise<boolean>
  /** Identify a persisted DSH-local owner whose delegation is installed by the Gateway. */
  readonly allowLocal?: (owner: number) => Promise<boolean>
  /** Revalidate the admitted Peer before entering its operation. */
  readonly authorize: <T>(
    peer: PeerScope,
    operation: (delegation: NativeDelegation) => Promise<T>,
  ) => Promise<T>
  /** Mount user-specific tools inside the unpublished Agent scope. */
  readonly mount: (agentCtx: Context, delegation: NativeDelegation) => Promise<void>
  readonly configured?: (agentCtx: Context, agent: Agent, delegation: NativeDelegation) => void
}

/** Install native operation and pre-publication listeners without granting Remote permissions.
 * @param ctx - effect-owned integration context with tools and agents injected.
 * @param options - verified delegation, placement, ownership, and capability providers.
 */
export function installNativeSessionExecution(
  ctx: Context,
  options: NativeSessionExecutionOptions,
): void {
  const current = new AsyncLocalStorage<{ delegation: NativeDelegation; creating: boolean }>()
  const bound = new WeakMap<Agent, NativeDelegation>()
  const runtimes = new WeakMap<Agent, { release: () => Promise<void> }>()

  async function prepare(id: SessionId, delegation: NativeDelegation): Promise<void> {
    const live = ctx.agents.get(id)
    if (live === undefined || bound.get(live)?.signal === delegation.signal) {
      return
    }
    const previous = bound.get(live)
    const runtime = runtimes.get(live)
    if (previous === undefined || previous.uid !== delegation.uid || runtime === undefined) {
      throw new Error('Native diagnosis requires a fresh delegated runtime')
    }
    if (!previous.signal.aborted
      && (live.status !== 'idle'
        || live.inbox.nextTurn.length > 0
        || live.inbox.nextStep.length > 0)) {
      throw new Error('Native diagnosis is still running with another delegated runtime')
    }
    await runtime.release()
    delegation.signal.throwIfAborted()
  }
  ctx.on('api-session/activated', async function handleApiSessionActivated(handle) {
    const delegation = bound.get(handle.agent)
    if (delegation === undefined) {
      return
    }
    let releasing: Promise<void> | undefined

    function release(): Promise<void> {
      releasing ??= handle.dispose()
      return releasing
    }
    runtimes.set(handle.agent, { release })

    function revoke(): void {
      void release().catch(() => { })
    }
    handle.agent.ctx.effect(function registerEffects() {
      delegation.signal.addEventListener('abort', revoke, { once: true })
      return () => {
        delegation.signal.removeEventListener('abort', revoke)
      }
    }, 'gateway: delegated runtime lifetime')
    if (delegation.signal.aborted) {
      await release()
      delegation.signal.throwIfAborted()
    }
  })
  ctx.on('api-session/follow-activation', ({ invocation }) => {
    if (invocation.peer.principal.kind === 'platform-user') {
      return true
    }
  })
  ctx.on(
    'api-session/creating',
    async function handleApiSessionCreating({ invocation, request }, next) {
      if (invocation.peer.principal.kind !== 'platform-user') {
        return next()
      }
      if (request.workspaceId !== options.workspaceId || request.cwd !== undefined) {
        throw new Error('Platform diagnosis requires its assigned workspace and preset')
      }
      return options.authorize(
        invocation.peer,
        delegation => current.run(
          { delegation, creating: true },
          async function handleRun() {
            if (request.agentPreset !== undefined
              && await options.allowPreset?.(request.agentPreset) !== true) {
              throw new Error('Platform diagnosis requires its assigned workspace and preset')
            }
            if (request.sessionId !== undefined
              && !options.owners.owns(request.sessionId, delegation.uid)) {
              throw new Error('Native diagnosis is not owned by this platform user')
            }
            const created = await next()
            ctx.remoteAccess.invalidate(invocation.peer.principal)
            return created
          },
        ),
      )
    },
  )
  ctx.on(
    'api-session/prompting',
    async function handleApiSessionPrompting({ invocation, request }, next) {
      if (invocation.peer.principal.kind !== 'platform-user') {
        return next()
      }
      return options.authorize(
        invocation.peer,
        delegation => current.run({ delegation, creating: false }, async function handleRun() {
          if (!options.owners.owns(request.sessionId, delegation.uid)) {
            throw new Error('Native diagnosis is not owned by this platform user')
          }
          await prepare(request.sessionId, delegation)
          delegation.signal.throwIfAborted()
          return next()
        }),
      )
    },
  )
  ctx.on(
    'api-session/activating',
    async function handleApiSessionActivating(id) {
      const owner = options.owners.owner(id)
      if (owner === undefined) {
        return
      }
      const operation = current.getStore()
      if (operation === undefined || operation.delegation.uid !== owner
        || operation.delegation.signal.aborted) {
        if (await options.allowLocal?.(owner) === true) return
        throw new Error('Verified platform delegation is required')
      }
      await prepare(id, operation.delegation)
    },
  )
  ctx.on(
    'api-session/configuring',
    async function handleApiSessionConfiguring(agentCtx, agent) {
      const operation = current.getStore()
      const owner = options.owners.owner(agent.id)
      if (operation === undefined) {
        if (owner !== undefined && await options.allowLocal?.(owner) !== true) {
          throw new Error('Verified platform delegation is required')
        }
        return
      }
      const { delegation, creating } = operation
      if ((owner !== undefined
        && owner !== delegation.uid)
        || (owner === undefined
          && !creating)) {
        throw new Error('Native diagnosis is not owned by this platform user')
      }
      await bindNativeDelegation(
        agentCtx,
        agent,
        delegation,
        options.allowedTools,
        options.mount,
        options.allowsManagedTool,
      )
      await options.owners.claim(agent.id, delegation.uid)
      delegation.signal.throwIfAborted()
      options.configured?.(agentCtx, agent, delegation)
      bound.set(agent, delegation)
    },
  )
}
