import { installNativePersona, OPERATIONS_PERSONA } from '../src/diagnosis.ts'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import ToolRuntime, { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { bindScopeParent, createScope, type Scope } from '@deepseek-ai/dsh-scope'
import { afterEach, expect, it, vi } from 'vitest'
import { bindNativeDelegation } from '../src/diagnosis.ts'
const contexts: Context[] = []
afterEach(async () => {
  while (contexts.length) {
    await contexts.pop()!.fiber.dispose()
  }
})

async function fixture() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const cancel = vi.fn()
  const parent = { id: SessionId('delegated'), cancel } as never as Agent
  const child = { id: SessionId('child') } as Agent
  const ordinary = { id: SessionId('ordinary') } as Agent
  bindScopeParent(child, parent)
  let mounted: Scope | undefined
  await ctx.plugin({
    inject: ['tools'], apply(inner: Context) {
      mounted = createScope(inner, parent)
    },
  })
  if (mounted === undefined) {
    throw new Error('missing delegated scope')
  }
  const scope = mounted
  const shell = vi.fn(async () => [{ type: 'text' as const, text: 'shell' }])
  const node = vi.fn(async () => [{ type: 'text' as const, text: 'node' }])
  ctx.tools.register(
    defineContentToolFixture(
      { name: 'bash', description: 'shell', parameters: {}, execute: shell },
    ),
  )
  scope.ctx.tools.register(
    defineContentToolFixture(
      { name: 'mcp__ops__nodes', description: 'nodes', parameters: {}, execute: node },
    ),
  )
  const run = (name: string, agent: Agent) => ctx.tools.execute(
    {
      name,
      agent,
      arguments: {},
      callId: ToolCallId(name),
      signal: new AbortController().signal,
    },
  )
  return { ctx, scope, parent, child, ordinary, shell, node, run, cancel }
}
it(
  'limits the delegated Agent and its children without restricting ordinary Host Agents',
  async () => {
    const { scope, parent, child, ordinary, shell, run } = await fixture()
    const revoke = new AbortController()
    await bindNativeDelegation(
      scope.ctx,
      parent,
      { uid: 1, token: 'private', signal: revoke.signal },
      ['mcp__ops__nodes'],
      async () => { },
    )
    expect((await run('mcp__ops__nodes', parent)).isError).toBe(false)
    expect((await run('bash', parent)).isError).toBe(true)
    expect((await run('bash', child)).isError).toBe(true)
    expect(shell).not.toHaveBeenCalled()
    expect((await run('bash', ordinary)).isError).toBe(false)
    await scope.dispose()
  },
)
it(
  'cancels the Agent and blocks even allowed tools after delegation is revoked',
  async () => {
    const { scope, parent, node, run, cancel } = await fixture()
    const revoke = new AbortController()
    await bindNativeDelegation(
      scope.ctx,
      parent,
      { uid: 1, token: 'private', signal: revoke.signal },
      ['mcp__ops__nodes'],
      async () => { },
    )
    revoke.abort()
    expect(cancel).toHaveBeenCalledWith(
      { kind: 'hook', reason: 'Platform authorization revoked' },
    )
    expect((await run('mcp__ops__nodes', parent)).isError).toBe(true)
    expect(node).not.toHaveBeenCalled()
    await scope.dispose()
  },
)
it(
  'rejects revoked credentials before mounting any capability',
  async () => {
    const { scope, parent } = await fixture()
    const revoke = new AbortController()
    revoke.abort()
    const mount = vi.fn(async () => { })
    await expect(
      bindNativeDelegation(
        scope.ctx,
        parent,
        { uid: 1, token: 'private', signal: revoke.signal },
        ['todo_write'],
        mount,
      ),
    ).rejects.toThrow()
    expect(mount).not.toHaveBeenCalled()
    await scope.dispose()
  },
)
it(
  'propagates capability mount failure and removes cancellation listeners on scope disposal',
  async () => {
    const { scope, parent, cancel } = await fixture()
    const revoke = new AbortController()
    await expect(
      bindNativeDelegation(
        scope.ctx,
        parent,
        { uid: 1, token: 'private', signal: revoke.signal },
        ['todo_write'],
        async () => {
          throw new Error('MCP unavailable')
        },
      ),
    ).rejects.toThrow(
      'MCP unavailable',
    )
    await scope.dispose()
    revoke.abort()
    expect(cancel).not.toHaveBeenCalled()
  },
)
it(
  'replaces only the delegated root persona and advertises only approved tools',
  async () => {
    const { ctx, scope, parent, child, ordinary } = await fixture()
    installNativePersona(scope.ctx, parent, ['mcp__ops__nodes'])
    const scoped = await ctx.systemPrompt.assemble({ scope: parent })
    expect(renderPrompt(scoped)).toContain(OPERATIONS_PERSONA)
    expect(scoped.tools.map(tool => tool.name)).toEqual(['mcp__ops__nodes'])
    expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: child }))).not.toContain(
      OPERATIONS_PERSONA,
    )
    expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: ordinary }))).not.toContain(
      OPERATIONS_PERSONA,
    )
    await scope.dispose()
    expect(renderPrompt(await ctx.systemPrompt.assemble({ scope: parent }))).not.toContain(
      OPERATIONS_PERSONA,
    )
  },
)
it(
  'does not let a static MCP allowlist bypass management disconnect',
  async () => {
    const { ctx, scope, parent, child, node, run } = await fixture()
    const revoke = new AbortController()
    let enabled = true

    function allowsManagedTool(name: string): boolean {
      return enabled && name === 'mcp__ops__nodes'
    }
    await bindNativeDelegation(
      scope.ctx,
      parent,
      { uid: 1, token: 'private', signal: revoke.signal },
      ['mcp__ops__nodes'],
      async () => { },
      allowsManagedTool,
    )
    installNativePersona(scope.ctx, parent, ['mcp__ops__nodes'], allowsManagedTool)
    expect((await run('mcp__ops__nodes', parent)).isError).toBe(false)
    enabled = false
    expect((await run('mcp__ops__nodes', parent)).isError).toBe(true)
    expect((await run('mcp__ops__nodes', child)).isError).toBe(true)
    expect(node).toHaveBeenCalledTimes(1)
    expect((await ctx.systemPrompt.assemble({ scope: parent })).tools).toEqual([])
  },
)

it(
  'requests native approval before run_script executes and advertises the tool',
  async () => {
    const { ctx, scope, parent, node, run } = await fixture()
    Object.assign(parent, { session: Session.create(parent.id) })
    parent.session.append('turn/start', { turn: 1 })
    await ctx.plugin(ApprovalService)
    ctx.on('approval/request', () => Promise.resolve<'allowed-once'>('allowed-once'))
    scope.ctx.tools.register(defineContentToolFixture({
      name: 'mcp__ops__run_script', description: 'execute', parameters: {}, execute: node,
    }))
    await bindNativeDelegation(
      scope.ctx,
      parent,
      { uid: 1, token: 'private', signal: new AbortController().signal },
      [],
      async () => { },
      () => true,
    )
    installNativePersona(scope.ctx, parent, [], () => true)
    const result = await run('mcp__ops__run_script', parent)
    expect(result.isError).toBe(false)
    expect(node).toHaveBeenCalledTimes(1)
    expect((await ctx.systemPrompt.assemble({ scope: parent })).tools.map(tool => tool.name))
      .toEqual(['mcp__ops__nodes', 'mcp__ops__run_script'])
    await scope.dispose()
  },
)
