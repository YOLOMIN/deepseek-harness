import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { RemoteInvocation, PeerId } from '@deepseek-ai/dsh-typert-protocol'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import { afterEach, expect, it, vi } from 'vitest'
import { NativeSessionOwnership } from '../src/diagnosis.ts'
import type { NativeDelegation } from '../src/diagnosis.ts'
import { installNativeSessionExecution } from '../src/diagnosis.ts'
const cleanup: Array<() => Promise<unknown>> = []
afterEach(async () => {
  while (cleanup.length) {
    await cleanup.pop()!()
  }
})

async function fixture(allowLocal?: (owner: number) => Promise<boolean>) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-native-sessions-'))
  cleanup.push(() => rm(home, { recursive: true, force: true }))
  const ctx = new Context()
  cleanup.push(() => ctx.fiber.dispose())
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  const owners = await NativeSessionOwnership.open(join(home, 'owners.json'))
  let revoke = new AbortController()
  const mount = vi.fn(async (_ctx: Context, _delegation: NativeDelegation) => { })
  const live = new Map<string, Agent>()
  ctx.provide('remoteAccess', { invalidate: vi.fn() } as never)
  ctx.provide('agents', { get: (id: string) => live.get(id) } as never)
  const fiber = ctx.plugin(
    {
      inject: ['tools', 'agents', 'remoteAccess'],

      apply(inner: Context) {
        installNativeSessionExecution(
          inner,
          {
            owners,
            workspaceId: 'platform' as WorkspaceId,
            allowedTools: ['todo_write'],
            mount,
            allowPreset: async presetId => presetId === 'managed-operations',
            ...(allowLocal === undefined ? {} : { allowLocal }),
            authorize: async (peer, operation) => {
              if (peer.principal.kind !== 'platform-user') {
                throw new Error('not platform user')
              }
              return operation(
                {
                  uid: peer.principal.uid,
                  token: `token-${peer.principal.uid}`,
                  signal: revoke.signal,
                },
              )
            },
          },
        )
      },
    },
  )
  await fiber
  const invocation = (uid: number): RemoteInvocation => ({
    request: { namespace: 'session', method: 'create', args: {} },
    service: 'sessionController',
    peer: {
      id: `peer-${uid}` as PeerId,
      ctx,
      principal: { kind: 'platform-user', uid },
      signal: revoke.signal,
      interactions: 'none',
      dispose: async () => { },
    },
    signal: revoke.signal,
    uplink: <T>() => ({ async *[Symbol.asyncIterator](): AsyncGenerator<T> { } }),
  })
  const create = async (uid: number, id: string) => ctx.waterfall(
    'api-session/creating',
    { invocation: invocation(uid), request: { workspaceId: 'platform' as WorkspaceId } },
    async () => {
      const agent = {
        id: SessionId(id),
        status: 'idle',
        inbox: { nextTurn: [], nextStep: [] },
        cancel: vi.fn(),
      } as never as Agent
      let scope: Scope | undefined
      await ctx.plugin({
        inject: ['tools'], apply(inner: Context) {
          scope = createScope(inner, agent)
        },
      })
      if (scope === undefined) {
        throw new Error('missing scope')
      }
      Object.defineProperty(agent, 'ctx', { value: scope.ctx })
      await ctx.serial('api-session/configuring', scope.ctx, agent)
      live.set(id, agent)
      await ctx.serial('api-session/activated', {
        agent, dispose: async () => {
          await scope!.ctx.fiber.dispose()
          if (live.get(id) === agent) {
            live.delete(id)
          }
        },
      })
      return { sessionId: agent.id }
    },
  )
  return {
    ctx, owners, mount, live, invocation, create, revoke, fiber, replaceLogin: () => {
      revoke = new AbortController()
    },
  }
}
it(
  'binds the verified creator before publishing native ownership',
  async () => {
    const { create, owners, mount } = await fixture()
    await expect(create(7, 'one')).resolves.toEqual({ sessionId: SessionId('one') })
    expect(owners.owner(SessionId('one'))).toBe(7)
    expect(mount).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ uid: 7, token: 'token-7' }),
    )
  },
)
it(
  'rejects foreign prompts before executing the continuation',
  async () => {
    const { ctx, create, invocation } = await fixture()
    await create(7, 'one')
    const next = vi.fn(async () => ({ accepted: true as const }))
    await expect(
      ctx.waterfall(
        'api-session/prompting',
        {
          invocation: invocation(8),
          request: {
            sessionId: SessionId('one'),
            requestId: 'foreign' as never,
            mode: 'queue',
            content: [{ type: 'text', text: 'private' }],
          },
        },
        next,
      ),
    ).rejects.toThrow(
      'Native diagnosis is not owned by this platform user',
    )
    expect(next).not.toHaveBeenCalled()
  },
)
it(
  'rejects caller-selected placement and presets before creating anything',
  async () => {
    const { ctx, invocation } = await fixture()
    for (const request of [
      { cwd: '/root' },
      { workspaceId: 'other' as WorkspaceId },
      { agentPreset: 'unrestricted' },
    ]) {
      const next = vi.fn()
      await expect(
        ctx.waterfall('api-session/creating', { invocation: invocation(7), request }, next),
      ).rejects.toThrow(
        'Platform diagnosis requires its assigned workspace and preset',
      )
      expect(next).not.toHaveBeenCalled()
    }
  },
)
it(
  'requires fresh delegation to restore persisted ownership and releases listeners on unload',
  async () => {
    const { ctx, owners, fiber } = await fixture()
    await owners.claim(SessionId('cold'), 7)
    await expect(ctx.serial('api-session/activating', SessionId('cold'))).rejects.toThrow(
      'Verified platform delegation is required',
    )
    await fiber.dispose()
    await expect(ctx.serial('api-session/activating', SessionId('cold'))).resolves.toBeUndefined()
  },
)
it(
  'lets a mapped local owner continue to local delegation instead of requiring an external login',
  async () => {
    const { ctx, owners } = await fixture(async owner => owner === 7)
    await owners.claim(SessionId('cold-local'), 7)
    await expect(ctx.serial('api-session/activating', SessionId('cold-local'))).resolves.toBeUndefined()
    await expect(ctx.serial('api-session/configuring', new Context(), {
      id: SessionId('cold-local'),
    } as never)).resolves.toBeUndefined()
  },
)
it(
  'keeps simultaneous creators credentials separate across asynchronous mounting',
  async () => {
    const { create, owners, mount } = await fixture()
    mount.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 5))
    })
    await Promise.all([create(7, 'one'), create(8, 'two')])
    expect(owners.owner(SessionId('one'))).toBe(7)
    expect(owners.owner(SessionId('two'))).toBe(8)
    expect(mount.mock.calls.map(([, delegation]) => delegation.token).sort()).toEqual(
      ['token-7', 'token-8'],
    )
  },
)
it(
  'drains an idle runtime before create reuse under a fresh verified login',
  async () => {
    const { ctx, create, invocation, replaceLogin, live } = await fixture()
    await create(7, 'one')
    replaceLogin()
    const next = vi.fn(async () => {
      await ctx.serial('api-session/activating', SessionId('one'))
      expect(live.has('one')).toBe(false)
      return { sessionId: SessionId('one') }
    })
    await expect(ctx.waterfall('api-session/creating', {
      invocation: invocation(7), request: {
        workspaceId: 'platform' as WorkspaceId, sessionId: SessionId('one'),
      },
    }, next)).resolves.toEqual({ sessionId: SessionId('one') })
  },
)
it('does not publish ownership when capability installation fails', async () => {
  const { create, owners, mount } = await fixture()
  mount.mockRejectedValueOnce(new Error('MCP initialization failed'))
  await expect(create(7, 'failed')).rejects.toThrow('MCP initialization failed')
  expect(owners.owner(SessionId('failed'))).toBeUndefined()
})
it(
  'drains a revoked runtime before admitting a fresh login for its owner',
  async () => {
    const { ctx, create, invocation, replaceLogin, revoke, live } = await fixture()
    await create(7, 'one')
    revoke.abort()
    replaceLogin()
    const next = vi.fn(async () => {
      await ctx.serial('api-session/activating', SessionId('one'))
      expect(live.has('one')).toBe(false)
      return { accepted: true as const }
    })
    await expect(
      ctx.waterfall(
        'api-session/prompting',
        {
          invocation: invocation(7),
          request: {
            sessionId: SessionId('one'),
            requestId: 'fresh' as never,
            mode: 'queue',
            content: [{ type: 'text', text: 'resume' }],
          },
        },
        next,
      ),
    ).resolves.toEqual(
      { accepted: true },
    )
    expect(next).toHaveBeenCalledOnce()
  },
)
it(
  'vetoes implicit platform follow activation without affecting unrelated callers',
  async () => {
    const { ctx, invocation, fiber } = await fixture()
    const request = { address: { kind: 'session' as const, sessionId: SessionId('cold') } }
    expect(ctx.bail('api-session/follow-activation', { invocation: invocation(7), request }))
      .toBe(
        true,
      )
    const ownerInvocation = {
      ...invocation(7),
      peer: { ...invocation(7).peer, principal: { kind: 'owner' as const } },
    }
    expect(ctx.bail('api-session/follow-activation', { invocation: ownerInvocation, request })).toBeUndefined()
    await fiber.dispose()
    expect(ctx.bail('api-session/follow-activation', { invocation: invocation(7), request }))
      .toBeUndefined()
  },
)
it(
  'rejects switching a live delegation while its runtime is running or has queued input',
  async () => {
    const { ctx, create, invocation, replaceLogin, live } = await fixture()
    await create(7, 'one')
    replaceLogin()
    const agent = live.get('one')!
    const next = vi.fn(async () => ({ accepted: true as const }))
    for (const state of [
      { status: 'running', inbox: { nextTurn: [], nextStep: [] } },
      { status: 'idle', inbox: { nextTurn: [{}], nextStep: [] } },
      { status: 'idle', inbox: { nextTurn: [], nextStep: [{}] } },
    ]) {
      Object.assign(agent, state)
      await expect(
        ctx.waterfall(
          'api-session/prompting',
          {
            invocation: invocation(7),
            request: {
              sessionId: SessionId('one'),
              requestId: 'busy' as never,
              mode: 'queue',
              content: [{ type: 'text', text: 'resume' }],
            },
          },
          next,
        ),
      ).rejects.toThrow(
        'Native diagnosis is still running',
      )
      expect(live.get('one')).toBe(agent)
    }
    expect(next).not.toHaveBeenCalled()
  },
)
it(
  'admits a registry-approved operations preset but refuses arbitrary presets',
  async () => {
    const { ctx, invocation } = await fixture()
    const next = vi.fn(async () => ({ sessionId: SessionId('managed') }))
    await expect(ctx.waterfall('api-session/creating', {
      invocation: invocation(7), request: {
        workspaceId: 'platform' as WorkspaceId, agentPreset: 'managed-operations',
      },
    }, next)).resolves.toEqual({ sessionId: SessionId('managed') })
    expect(next).toHaveBeenCalledOnce()
  },
)
it('rejects reuse of another users blank before activating or mounting it', async () => {
  const { ctx, create, invocation } = await fixture()
  await create(7, 'private-blank')
  const next = vi.fn(async () => ({ sessionId: SessionId('private-blank') }))
  await expect(ctx.waterfall('api-session/creating', {
    invocation: invocation(8), request: {
      workspaceId: 'platform' as WorkspaceId, sessionId: SessionId('private-blank'),
    },
  }, next)).rejects.toThrow('Native diagnosis is not owned by this platform user')
  expect(next).not.toHaveBeenCalled()
})
