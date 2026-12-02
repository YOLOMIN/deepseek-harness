import type { Context } from '@deepseek-ai/cordis';
import { join } from 'node:path';
import { SessionId } from '@deepseek-ai/dsh-session/types';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import type { PeerId, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol';
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types';
import { NativeSessionOwnership } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import { installNativeSessionExecution } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
export const name = 'native-platform-probe';
export const inject = ['tools', 'agents', 'remoteAccess'];

export async function apply(ctx: Context): Promise<void> {
  const home = process.env.DSH_NATIVE_PROBE_HOME;
  if (!home) {
    throw new Error('probe home missing');
  }
  const owners = await NativeSessionOwnership.open(join(home, 'owners.json'));
  const revoked = new AbortController();
  let invoked = 0;
  installNativeSessionExecution(
    ctx,
    {
      owners,
      workspaceId: 'platform' as WorkspaceId,
      allowedTools: ['native_probe_allowed'],
      authorize: async (_peer, operation) => operation({ uid: 7, token: 'probe-token', signal: revoked.signal }),
      mount: async (agentCtx, delegation) => {
        if (delegation.uid !== 7 || delegation.token !== 'probe-token') {
          throw new Error('wrong delegated subject');
        }
        agentCtx.tools.register(
          {
            name: 'native_probe_allowed',
            description: 'test capability',
            parameters: { type: 'object', properties: {} },
            output: {
              schema: { type: 'string' },
              render: (_args, value) => [
                { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) },
              ],
            },
            execute: async () => {
              invoked += 1;
              return 'delegated result';
            },
          },
        );
      },
    },
  );
  const invocation: RemoteInvocation = {
    request: { namespace: 'session', method: 'create', args: {} },
    service: 'sessionController',
    peer: {
      id: 'native-probe' as PeerId,
      ctx,
      principal: { kind: 'platform-user', uid: 7 },
      interactions: 'none',
      signal: revoked.signal,
      dispose: async () => { },
    },
    signal: revoked.signal,
    uplink: <T>() => ({ async *[Symbol.asyncIterator](): AsyncGenerator<T> { } }),
  };
  const id = SessionId(`native-probe-${Date.now()}`);
  await ctx.waterfall(
    'api-session/creating',
    { invocation, request: { workspaceId: 'platform' as WorkspaceId } },
    async () => {
      const handle = await ctx.agents.create({
        sessionId: id, meta: { cwd: home }, setup: async (agentCtx, agent) => {
          await ctx.serial('api-session/configuring', agentCtx, agent);
        },
      });
      try {
        await ctx.serial('api-session/activated', handle);
        const run = (name: string) => ctx.tools.execute(
          {
            agent: handle.agent,
            name,
            arguments: {},
            callId: ToolCallId(name),
            signal: new AbortController().signal,
          },
        );
        const result = await run('native_probe_allowed');
        if (result.isError || invoked !== 1
          || !JSON.stringify(result.content).includes('delegated result')) {
          throw new Error(`native capability failed: ${JSON.stringify(result)}; invoked=${invoked}`);
        }
        revoked.abort();
        if (!(await run('native_probe_allowed')).isError || invoked !== 1) {
          throw new Error('revoked capability executed');
        }
        if (owners.owner(id) !== 7) {
          throw new Error('ownership missing');
        }
      } finally {
        await handle.dispose();
      }
      return { sessionId: id };
    },
  );
  console.error('NATIVE_PLATFORM_SCOPE_VERIFIED');
}
