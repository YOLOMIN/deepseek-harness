import { installNativePersona, OPERATIONS_PERSONA } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt';
import { NativeReceipts } from '../../src/solution-integration/receipt-store.ts';
import { pushSolution } from '../../src/solutions.ts';
import { LlmAdapter, type StreamChunk } from '@deepseek-ai/dsh-llm';
import { NativeSolutions } from '../../src/solution-integration/completion-forwarder.ts';
import { readNativeHistory } from '../../src/session-adapter/history-projection.ts';
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-session-controller';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { runNativeChat } from '../../src/session-adapter/chat-handler.ts';
import { observeNativePrompt } from '../../src/session-adapter/prompt-observer.ts';
import type { SseEvent } from '../../src/session-adapter/sse-event.ts';
import AiopsMcpController from '@deepseek-ai/dsh-aiops-mcp-controller';
import { ToolCallId } from '@deepseek-ai/dsh-llm';
import type { PeerId, PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import type { SessionCreateValue } from '@deepseek-ai/dsh-api-session-controller/types';
import { NativeSessionOwnership } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import { installNativeSessionExecution } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
const plan = [
  '# Inspect node pressure',
  'Approval is required before executing this read-only check.',
  '```json',
  '[{"node":"node-1","cmd":"uptime"}]',
  '```',
].join(
  String.fromCharCode(10),
);

class SuccessfulDiagnosisAdapter extends LlmAdapter {

  async * stream(): AsyncIterable<StreamChunk> {
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text: plan };
    yield { type: 'block-end', index: 0, block: { type: 'text', text: plan } };
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}
export const name = 'native-gateway-probe';
export const inject = [
  'tools',
  'agents',
  'workspaceRegistry',
  'sessionController',
  'typertGateway',
  'remoteAccess',
  'systemPrompt',
  'llm',
];

export async function apply(ctx: Context): Promise<void> {
  const home = process.env.DSH_NATIVE_PROBE_HOME;
  if (!home) {
    throw new Error('probe home missing');
  }
  const success = process.env.DSH_NATIVE_PROBE_SUCCESS === '1';
  if (success) {
    ctx.llm.registerAdapter(['native-success-probe'], new SuccessfulDiagnosisAdapter());
  }
  const receiptsPath = join(home, 'receipts.json');
  const receipts = await NativeReceipts.open(receiptsPath);
  const solutionRequests: Array<{
    user: string | string[] | undefined
    body: Record<string, unknown>
  }> = [];
  const workspace = await ctx.workspaceRegistry.create(home);
  const owners = await NativeSessionOwnership.open(join(home, 'gateway-owners.json'));
  const logins = new Map<number, AbortController>([
    [7, new AbortController()],
    [8, new AbortController()],
  ]);
  const admitted: number[] = [];
  const requests: Array<{
    method: string
    authorization: string | undefined
    user: string | undefined
  }> = [];
  const server = createServer(
    (req, res) => {
      void (async () => {
        if (req.url?.startsWith('/v0/servers')) {
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify(
              {
                servers: [
                  {
                    server: {
                      name: 'scheduler-tools',
                      remotes: [
                        {
                          type: 'streamable-http',
                          url: `${platformOrigin}/custom-mcp`,
                        },
                      ],
                    },
                  },
                ],
              },
            ),
          );
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405).end();
          return;
        }
        const chunks: Buffer[] = [];
        for await (const chunk of req as AsyncIterable<Buffer>) {
          chunks.push(Buffer.from(chunk));
        }
        if (req.url === '/solutions') {
          if (req.headers.authorization !== 'Bearer service-probe'
            || req.headers['x-scmms-user'] !== 'user-7') {
            res.writeHead(403).end();
            return;
          }
          solutionRequests.push(
            {
              user: req.headers['x-scmms-user'],
              body: JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>,
            },
          );
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({ status: 0, data: { id: 'success-plan-1' } }),
          );
          return;
        }
        const rpc = JSON.parse(Buffer.concat(chunks) .toString()) as {
          id?: number
          method: string
          params?: {
            name?: string
          }
        };
        const delegation = req.headers['x-scmms-user'];
        const token = typeof delegation === 'string' ? delegation : undefined;
        requests.push(
          { method: rpc.method, authorization: req.headers.authorization, user: token },
        );
        if (req.headers.authorization !== 'Bearer service-probe'
          || (token !== undefined && !['user-7', 'user-8'].includes(token))) {
          res.writeHead(401).end();
          return;
        }
        if (rpc.id === undefined) {
          res.writeHead(202).end();
          return;
        }
        if (rpc.method === 'tools/call' && token === undefined) {
          res.writeHead(401).end();
          return;
        }
        const uid = token === 'user-7' ? 7 : 8;
        let result: unknown;
        if (rpc.method === 'tools/list' && token === undefined) {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { tools: [] } }),
          );
          return;
        }
        if (rpc.method === 'initialize') {
          result = {
            protocolVersion: '2025-11-25',
            capabilities: { tools: {} },
            serverInfo: { name: 'platform-probe', version: '1' },
          };
        }
        else if (rpc.method === 'tools/list') {
          result = {
            tools: [
              {
                name: 'identity',
                description: 'Read permitted subject',
                inputSchema: { type: 'object', properties: {} },
              },
              {
                name: 'restricted',
                description: 'Privileged test operation',
                inputSchema: { type: 'object', properties: {} },
              },
            ],
          };
        }
        else if (rpc.method === 'tools/call') {
          if (rpc.params?.name === 'restricted' && uid === 8) {
            result = {
              isError: true,
              content: [{ type: 'text', text: 'platform permission denied' }],
            };
          }
          else {
            admitted.push(uid);
            result = { content: [{ type: 'text', text: `subject-${uid}` }] };
          }
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(
            JSON.stringify(
              { jsonrpc: '2.0', id: rpc.id, error: { code: -32601, message: 'unsupported' } },
            ),
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result }),
        );
      })().catch(
        () => {
          if (!res.headersSent) {
            res.writeHead(500);
          }
          res.end();
        },
      );
    },
  );
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('MCP address missing');
  }
  ctx.effect(() => () => new Promise<void>((resolve, reject) => server.close((error) => {
    if (error !== undefined) { reject(error); } else { resolve(); }
  })), 'probe MCP server');
  const platformOrigin = `http://127.0.0.1:${address.port}`;
  const controller = new AiopsMcpController(
    ctx,
    {
      registryOrigin: platformOrigin,
      namespaceId: 'public',
      authToken: 'service-probe',
      consoleOrigin: '',
      consoleUsername: '',
      consolePassword: '',
      settingsPath: join(home, 'managed-mcp.json'),
      requestTimeoutMs: 5000,
      consoleTimeoutMs: 5000,
    },
  );
  await controller.connect({ name: 'scheduler-tools' });
  if (controller.allowsTool('mcp__scheduler-tools__identity')
    || controller.allowsTool('mcp__other__identity')) {
    throw new Error('managed tool catalog mismatch');
  }
  await controller.restoreConnections();
  const allowsManagedTool = (name: string): boolean => controller.allowsTool(name);
  let pushedNative = 0;
  const nativeSolutions = new NativeSolutions(
    async (delegation, input) => {
      pushedNative += 1;
      return pushSolution(
        {
          platformOrigin,
          solutionsPath: '/solutions',
          serviceToken: 'service-probe',
          externalUser: delegation.token,
          timeoutMs: 2000,
          signal: delegation.signal,
        },
        input,
      );
    },
    (uid, id, turn, result) => receipts.save(uid, id, turn, result),
  );
  installNativeSessionExecution(
    ctx,
    {
      configured: (agentCtx, agent, delegation) => {
        installNativePersona(agentCtx, agent, [], allowsManagedTool);
        nativeSolutions.attach(agentCtx, agent, delegation);
      },
      owners,
      workspaceId: workspace.id,
      allowedTools: [],
      allowsManagedTool,
      authorize: async (peer, operation) => {
        if (peer.principal.kind !== 'platform-user') {
          throw new Error('invalid principal');
        }
        const uid = peer.principal.uid;
        return operation({ uid, token: `user-${uid}`, signal: logins.get(uid)!.signal });
      },
      mount: async (agentCtx, delegation) => {
        if (success) {
          agentCtx.on(
            'agent/request',
            async (_payload, next) => ({ ...await next(), provider: 'native-success-probe', model: 'success' }),
            { prepend: true },
          );
        }
        else {
          agentCtx.on('agent/pre-step', async () => ({ kind: 'reject' }), { prepend: true });
        }
        await controller.mountForAgent(
          agentCtx,
          delegation.token,
          platformOrigin,
          delegation.signal,
        );
      },
    },
  );
  ctx.remoteAccess.registerPolicy(
    'platform-user',
    {
      bindings: principal => [
        {
          role: { name: 'probe:create', resource: 'workspace', actions: ['session/create'] },
          resource: { kind: 'workspace', id: workspace.id },
        },
        ...owners.sessions(principal.uid).map(
          id => ({
            role: {
              name: 'probe:owned',
              resource: 'session' as const,
              actions: [
                'session/create',
                'session/prompt',
                'session/page',
                'session/projections',
                'session/follow',
              ] as const,
            },
            resource: { kind: 'session' as const, id },
          }),
        ),
      ],
    },
  );
  const peer = (uid: number): PeerScope => ({
    id: `gateway-probe-${uid}` as PeerId,
    ctx,
    principal: { kind: 'platform-user', uid },
    interactions: 'none',
    signal: logins.get(uid)!.signal,
    dispose: async () => { },
  });
  const call = (uid: number, method: string, request: unknown) => ctx.typertGateway.invoke(
    { peer: peer(uid), namespace: 'session', method, args: { request } },
  );
  const ids = [];
  try {
    if (success) {
      const frames: SseEvent[] = [];
      await runNativeChat(
        ctx,
        {
          peer: peer(7),
          workspaceId: workspace.id,
          owners,
          message: 'inspect pressure',
          signal: new AbortController().signal,
          completion: (id, request) => nativeSolutions.result(id, request),
          send: frame => frames.push(frame),
        },
      );
      const id = owners.sessions(7)[0];
      if (id === undefined) {
        throw new Error('successful diagnosis missing owner');
      }
      ids.push(id);
      const agent = ctx.agents.get(id)!;
      await agent.whenIdle();
      if (frames[0]?.event !== 'session'
        || frames.filter(frame => frame.event === 'final').length !== 1
        || frames.find(frame => frame.event === 'final')?.data.text !== plan
        || frames.filter(
          frame => frame.event === 'solution' && frame.data.id === 'success-plan-1'
            && frame.data.pushed === true,
        ).length !== 1
        || frames.some(frame => frame.event === 'error')) {
        throw new Error(`successful native stream invalid: ${JSON.stringify(frames)}`);
      }
      if (pushedNative !== 1 || solutionRequests.length !== 1
        || solutionRequests[0]?.body.sessionId !== id
        || solutionRequests[0]?.body.question !== 'inspect pressure'
        || JSON.stringify(solutionRequests[0]?.body.tools) !== '[{"node":"node-1","cmd":"uptime"}]'
        || JSON.stringify(solutionRequests[0]?.body).includes('user-7')) {
        throw new Error('successful native push duplicated or lost attribution');
      }
      const restored = await NativeReceipts.open(receiptsPath);
      const history = await readNativeHistory(
        ctx,
        peer(7),
        id,
        turn => restored.get(7, id, turn),
      );
      if (history.active || history.durationMs === null || history.conclusion !== plan
        || history.messages.find(
          message => message.who === 'agent',
        )?.solution?.id !== 'success-plan-1') {
        throw new Error(
          `successful history lost answer, duration or durable receipt: ${JSON.stringify(history)}`,
        );
      }
      if (history.messages.some(
        message => message.who === 'agent' && message.solution !== undefined
          && message.solutions?.length !== 1,
      )) {
        throw new Error('successful receipt array missing');
      }
      let denied = false;
      try {
        await readNativeHistory(ctx, peer(8), id, turn => restored.get(8, id, turn));
      } catch {
        denied = true;
      }
      if (!denied || restored.get(8, id, 1) !== undefined || solutionRequests.length !== 1) {
        throw new Error('successful history crossed ownership');
      }
      for (let round = 2; round <= 3; round += 1) {
        const oldAgent = ctx.agents.get(id)!;
        await oldAgent.whenIdle();
        logins.set(7, new AbortController());
        const followup: SseEvent[] = [];
        await runNativeChat(
          ctx,
          {
            peer: peer(7),
            workspaceId: workspace.id,
            owners,
            sessionId: id,
            message: `follow-up ${round}`,
            signal: new AbortController().signal,
            send: frame => followup.push(frame),
          },
        );
        await ctx.agents.get(id)!.whenIdle();
        if (ctx.agents.get(id) === oldAgent || followup[0]?.data.sessionId !== id
          || followup.filter(frame => frame.event === 'final').length !== 1
          || followup.some(frame => frame.event === 'error')) {
          throw new Error(`fresh delegation failed on round ${round}: ${JSON.stringify(followup)}`);
        }
        const continued = await readNativeHistory(ctx, peer(7), id);
        if (continued.messages.filter(message => message.who === 'user').length !== round
          || !continued.messages.some(message => message.text === `follow-up ${round}`)) {
          throw new Error('multi-turn history was lost');
        }
        let foreignRejected = false;
        try {
          await runNativeChat(
            ctx,
            {
              peer: peer(8),
              workspaceId: workspace.id,
              owners,
              sessionId: id,
              message: 'foreign follow-up',
              signal: new AbortController().signal,
              send: () => { },
            },
          );
        } catch {
          foreignRejected = true;
        }
        if (!foreignRejected) {
          throw new Error('fresh delegation bypassed session ownership');
        }
      }
    } else {
      for (const uid of [7, 8]) {
        const created = await call(uid, 'create', { workspaceId: workspace.id }) as SessionCreateValue;
        ids.push(created.sessionId);
        const reused = await call(
          uid,
          'create',
          { workspaceId: workspace.id, sessionId: created.sessionId },
        ) as SessionCreateValue;
        if (reused.sessionId !== created.sessionId) {
          throw new Error('owned blank session was not reused');
        }
        let foreignReuseDenied = false;
        try {
          await call(
            uid === 7 ? 8 : 7,
            'create',
            { workspaceId: workspace.id, sessionId: created.sessionId },
          );
        } catch {
          foreignReuseDenied = true;
        }
        if (!foreignReuseDenied) {
          throw new Error('foreign blank reuse was authorized');
        }
        const personaAgent = ctx.agents.get(created.sessionId)!;
        const assembly = await ctx.systemPrompt.assemble({ scope: personaAgent });
        if (!renderPrompt(assembly).includes(OPERATIONS_PERSONA)
          || assembly.tools.some(
            tool => !['mcp__scheduler-tools__identity', 'mcp__scheduler-tools__restricted'].includes(
              tool.name,
            ),
          )) {
          throw new Error('native operations persona or tool catalog missing');
        }
        ctx.remoteAccess.invalidate();
        if (!workspace.sessionIds.includes(created.sessionId)
          || owners.owner(created.sessionId) !== uid) {
          throw new Error('creation ownership or placement lost');
        }
        const createdAgent = ctx.agents.get(created.sessionId);
        if (!createdAgent) {
          throw new Error('created runtime missing');
        }
        const frames: SseEvent[] = [];
        const observation = observeNativePrompt(
          ctx,
          createdAgent,
          `probe-${uid}`,
          frame => frames.push(frame),
        );
        const foreignFrames: SseEvent[] = [];
        const foreignObservation = observeNativePrompt(
          ctx,
          createdAgent,
          'unrelated-request',
          frame => foreignFrames.push(frame),
        );
        const result = await call(
          uid,
          'prompt',
          {
            sessionId: created.sessionId,
            requestId: `probe-${uid}`,
            mode: 'queue',
            content: [{ type: 'text', text: `inspect for user ${uid}` }],
          },
        );
        if (JSON.stringify(result) !== '{"accepted":true}') {
          throw new Error('prompt was not accepted');
        }
        const agent = ctx.agents.get(created.sessionId);
        if (!agent) {
          throw new Error('native runtime missing');
        }
        await agent.whenIdle();
        await observation.done;
        foreignObservation.dispose();
        if (frames.length !== 1 || frames[0]?.event !== 'error'
          || !String(frames[0].data.message).includes('blocked')
          || foreignFrames.length !== 0) {
          throw new Error('request-scoped stream did not isolate its blocked turn');
        }
        let unlock!: () => void;
        const maintenance = agent.runMaintenance(() => new Promise<void>((resolve) => {
          unlock = resolve;
        }));
        const canceledFrames: SseEvent[] = [];
        const canceled = observeNativePrompt(
          ctx,
          agent,
          `cancel-${uid}`,
          frame => canceledFrames.push(frame),
        );
        try {
          await call(
            uid,
            'prompt',
            {
              sessionId: created.sessionId,
              requestId: `cancel-${uid}`,
              mode: 'queue',
              content: [{ type: 'text', text: 'remove before execution' }],
            },
          );
          const pending = agent.inbox.nextTurn.find(
            message => message.source.kind === 'user' && 'rpcId' in message.source
              && message.source.rpcId === `cancel-${uid}`,
          );
          if (!pending) {
            throw new Error('pending input was not removable');
          }
          await call(
            uid,
            'prompt',
            {
              sessionId: created.sessionId,
              requestId: `preserve-${uid}`,
              mode: 'queue',
              content: [{ type: 'text', text: 'unrelated queued request' }],
            },
          );
          canceled.cancel();
          const preserved = agent.inbox.nextTurn.find(
            message => message.source.kind === 'user' && 'rpcId' in message.source
              && message.source.rpcId === `preserve-${uid}`,
          );
          if (!preserved || !agent.inbox.remove(preserved.id)) {
            throw new Error('request cancellation removed unrelated queued work');
          }
          await canceled.done;
          if (canceledFrames.length !== 1 || canceledFrames[0]?.event !== 'status'
            || canceledFrames[0].data.cancelled !== true) {
            throw new Error('unclaimed cancellation was not settled');
          }
        } finally {
          canceled.dispose();
          unlock();
          await maintenance;
        }
        if (!agent.session.snapshotEvents().some(
          event => event.type === 'agent/inbox/spliced'
            && event.data.inserted.some(
              message => message.source.kind === 'user' && 'principal' in message.source
                && message.source.principal?.kind === 'platform-user'
                && message.source.principal.uid === uid,
            ),
        )) {
          throw new Error('durable prompt attribution lost');
        }
        const newFrames: SseEvent[] = [];
        await runNativeChat(
          ctx,
          {
            peer: peer(uid),
            workspaceId: workspace.id,
            owners,
            message: 'create from native driver',
            signal: new AbortController().signal,
            send: frame => newFrames.push(frame),
          },
        );
        const newId = newFrames[0]?.data.sessionId;
        if (typeof newId !== 'string' || newFrames[0]?.event !== 'session'
          || newFrames[1]?.event !== 'error') {
          throw new Error('native driver creation failed');
        }
        const newOwned = owners.sessions(uid).find(id => id === newId);
        if (!newOwned || !workspace.sessionIds.includes(newOwned)) {
          throw new Error('driver creation lost ownership');
        }
        ids.push(newOwned);
        const history = await readNativeHistory(ctx, peer(uid), created.sessionId);
        if (!history.messages.some(message => message.text === `inspect for user ${uid}`)
          || history.active
          || history.durationMs !== null) {
          throw new Error('blocked native history was misrepresented');
        }
        let pushedBlocked = false;
        const nativeFrames: SseEvent[] = [];
        await runNativeChat(
          ctx,
          {
            peer: peer(uid),
            workspaceId: workspace.id,
            owners,
            sessionId: created.sessionId,
            message: 'native driver diagnosis',
            completion: async () => {
              pushedBlocked = true;
              return { pushed: true };
            },
            signal: new AbortController().signal,
            send: frame => nativeFrames.push(frame),
          },
        );
        if (pushedBlocked || nativeFrames.length !== 2 || nativeFrames[0]?.event !== 'session'
          || nativeFrames[1]?.event !== 'error') {
          throw new Error('native driver did not report its blocked turn');
        }
        const blockedFrames: SseEvent[] = [];
        let foreignDenied = false;
        try {
          await runNativeChat(
            ctx,
            {
              peer: peer(uid === 7 ? 8 : 7),
              workspaceId: workspace.id,
              owners,
              sessionId: created.sessionId,
              message: 'foreign driver',
              signal: new AbortController().signal,
              send: frame => blockedFrames.push(frame),
            },
          );
        } catch {
          foreignDenied = true;
        }
        if (!foreignDenied || blockedFrames.length !== 0) {
          throw new Error('native driver leaked foreign diagnosis frames');
        }
        const tool = await ctx.tools.execute(
          {
            agent,
            name: 'mcp__scheduler-tools__identity',
            arguments: {},
            callId: ToolCallId(`probe-${uid}`),
            signal: new AbortController().signal,
          },
        );
        if (tool.isError || !JSON.stringify(tool.content).includes(`subject-${uid}`)) {
          throw new Error('tool delegation mismatch');
        }
        const beforeBlocked = requests.filter(
          request => request.method === 'tools/call',
        ).length;
        const blocked = await ctx.tools.execute(
          {
            agent,
            name: 'bash',
            arguments: { command: 'true' },
            callId: ToolCallId('blocked-local'),
            signal: new AbortController().signal,
          },
        );
        if (!blocked.isError
          || requests.filter(
            request => request.method === 'tools/call',
          ).length !== beforeBlocked) {
          throw new Error('local executor bypassed delegated guard');
        }
        if (uid === 8) {
          const denied = await ctx.tools.execute(
            {
              agent,
              name: 'mcp__scheduler-tools__restricted',
              arguments: {},
              callId: ToolCallId('restricted'),
              signal: new AbortController().signal,
            },
          );
          if (!denied.isError
            || !JSON.stringify(denied.content) .includes('platform permission denied')) {
            throw new Error('MCP permission denial was lost');
          }
        }
        for (const method of ['prompt', 'page', 'projections']) {
          let request: Record<string, unknown>;
          if (method === 'page') {
            request = {
              address: { kind: 'session', sessionId: created.sessionId },
              throughSeq: agent.session.seq - 1,
            };
          } else if (method === 'projections') {
            request = { sessionId: created.sessionId };
          } else {
            request = {
              sessionId: created.sessionId,
              requestId: 'foreign',
              mode: 'queue',
              content: [{ type: 'text', text: 'foreign' }],
            };
          }
          let denied = false;
          try {
            await call(uid === 7 ? 8 : 7, method, request);
          } catch (error: unknown) {
            denied = (error as { code?: string }).code === 'remote-access/denied';
            if (!denied) {
              throw new Error(`unexpected ${method} error: ${String(error)}`);
            }
          }
          if (!denied) {
            throw new Error(`foreign ${method} was not denied by Gateway`);
          }
        }
      }
    }
    if (!success
      && (!requests.some(
        request => request.method === 'tools/call'
          && request.user === 'user-7',
      )
        || !requests.some(
          request => request.method === 'tools/call'
            && request.user === 'user-8',
        )
        || requests.some(request => request.authorization !== 'Bearer service-probe'))) {
      throw new Error('MCP user header missing');
    }
    if (!success && pushedNative !== 0) {
      throw new Error('blocked runtime pushed a solution');
    }
    if (!success) {
      await controller.disconnect({ name: 'scheduler-tools' });
      if (controller.allowsTool('mcp__scheduler-tools__identity')) {
        throw new Error('disconnected tool still permitted');
      }
      for (const id of ids) {
        const agent = ctx.agents.get(id);
        if (!agent) {
          continue;
        }
        const result = await ctx.tools.execute(
          {
            agent,
            name: 'mcp__scheduler-tools__identity',
            arguments: {},
            callId: ToolCallId('disabled-managed'),
            signal: new AbortController().signal,
          },
        );
        if (!result.isError) {
          throw new Error('disconnected tool executed');
        }
      }
    }
    if (!success && admitted.join(',') !== '7,8') {
      throw new Error('cross-account tool execution');
    }
  } finally {
    for (const login of logins.values()) {
      login.abort();
    }
    for (const id of ids) {
      for (let attempt = 0; ctx.agents.get(id) !== undefined && attempt < 100; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      if (ctx.agents.get(id) !== undefined) {
        throw new Error('revoked runtime did not release');
      }
    }
  }
  process.send?.({ nativeGatewayVerified: true });
}
