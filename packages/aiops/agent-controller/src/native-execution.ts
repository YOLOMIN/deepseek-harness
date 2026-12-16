/** Agent-local delegated execution capabilities for the shared Web Host. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-tools'

/** Verified in-memory authorization retained only by the owning execution scope. */
export interface NativeDelegation {
  /** Platform subject that owns the diagnosis. */
  readonly uid: number
  /** User credential forwarded only to the platform MCP client. */
  readonly token: string
  /** Verified platform login name used as the approval actor, when available. */
  readonly username?: string
  /** Revocation lifetime of the originating platform login. */
  readonly signal: AbortSignal
}

/** Return whether a managed tool may run only through an approved solution. */
export function requiresSolutionApproval(name: string): boolean {
  return name.endsWith('__run_script')
}

/** Install an executor guard before mounting delegated capabilities.
 * @param agentCtx - unpublished Agent scope, never the shared Host context.
 * @param agent - Agent whose activity is cancelled on credential revocation.
 * @param delegation - verified user credential and its revocation lifetime.
 * @param allowedTools - exact tool names permitted in this Agent and its children.
 * @param mount - mount user-specific capabilities inside the guarded scope.
 */
export async function bindNativeDelegation(
  agentCtx: Context,
  agent: Agent,
  delegation: NativeDelegation,
  allowedTools: readonly string[],
  mount: (agentCtx: Context, delegation: NativeDelegation) => Promise<void>,
  allowsManagedTool?: (name: string) => boolean,
): Promise<void> {
  delegation.signal.throwIfAborted()
  const allowed = new Set(allowedTools)
  agentCtx.tools.guard(
    function authorizeToolExecution(exec) {
      if (delegation.signal.aborted) {
        return 'Platform authorization revoked; return to the operations platform to sign in.'
      }
      const permitted = exec.name.startsWith('mcp__') && allowsManagedTool !== undefined
        ? allowsManagedTool(exec.name)
        : allowed.has(exec.name)
      if (permitted) {
        return undefined
      }
      return 'Platform-delegated diagnosis must use authorized platform tools; this capability is not permitted.'
    },
  )
  agentCtx.on('tools/pre-execute', async (exec, next) => {
    if (!requiresSolutionApproval(exec.name)) return next()
    return {
      kind: 'ask',
      reason: '批准在目标节点执行脚本',
      displayReason: {
        en: 'Approve script execution on the target node',
        zh: '允许本次脚本在目标节点执行',
      },
    }
  })
  agentCtx.effect(function registerEffects() {

    function cancel(): void {
      agent.cancel({ kind: 'hook', reason: 'Platform authorization revoked' })
    }
    delegation.signal.addEventListener('abort', cancel, { once: true })
    if (delegation.signal.aborted) {
      cancel()
    }
    return () => {
      delegation.signal.removeEventListener('abort', cancel)
    }
  }, 'gateway: delegated Agent cancellation')
  await mount(agentCtx, delegation)
  delegation.signal.throwIfAborted()
}
