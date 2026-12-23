import { createServer, IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { Context } from '@deepseek-ai/cordis';
import { SessionId } from '@deepseek-ai/dsh-session/types';
import { RemoteError, type PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import { HostConnectionService } from '../../client/connection/src/rpc-host.ts';
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access';
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local';
import WebServer from '@deepseek-ai/dsh-host-webserver';
import { Config, apply, inject } from '../src/index.ts';
const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()!();
  }
});

async function fixture(
  healthy = true,
  history?: unknown[],
  isolated = false,
  historyUid = 1,
  nativeOwner = false,
  nativeExecutionEnabled = false,
  consoleAdmin = false,
  gatewayTokens: string[] = ['gateway-secret'],
  browserTarget = '',
  platformSettings: Record<string, unknown> = {},
  approvalEvents: Array<Record<string, unknown>> = [],
  staleNativeOwner = false,
) {
  const home = await mkdtemp(join(tmpdir(), 'dsh-aiops-gateway-'));
  if (history !== undefined) {
    await mkdir(join(home, 'users'));
    await writeFile(
      join(
        home,
        'users',
        `${historyUid}.json`,
      ),
      JSON.stringify(history),
      'utf8',
    );
  }
  if (nativeOwner) {
    await writeFile(
      join(home, 'native-session-owners.json'),
      JSON.stringify({
        version: 1,
        sessions: [
          { id: 'persisted-native', uid: 1 },
          ...(staleNativeOwner ? [{ id: 'stale-native', uid: 1 }] : []),
        ],
      }),
      'utf8',
    );
  }
  cleanups.push(() => rm(home, { recursive: true, force: true }));
  const redeemed = new Set<string>();
  let identityValid = true;
  const revokedSubjects = new Set<string>();
  const mcpHeaders: Array<{ authorization: string | undefined; user: string | undefined }> = [];
  const upstream = createServer(
    (req, res) => {
      if (req.url === '/api/aiops/ticket-login') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        req.on(
          'end',
          () => {
            const { ticket } = JSON.parse(Buffer.concat(chunks) .toString()) as {
              ticket?: string
            };
            if ((ticket !== 'platformIssuedTicket_abc123_-XYZ'
              && ticket !== 'platformIssuedTicket_userTwo123')
              || redeemed.has(ticket)) {
              res.statusCode = 401;
              res.end('{}');
              return;
            }
            redeemed.add(ticket);
            const second = ticket === 'platformIssuedTicket_userTwo123';
            res.end(
              JSON.stringify(
                {
                  status: 0,
                  data: {
                    delegationToken: second ? 'user-two' : 'user-one',
                    username: second ? 'auditor-two' : 'operator-one',
                    role: second ? 3 : 1,
                  },
                },
              ),
            );
          },
        );
        return;
      }
      if (req.url === '/api/aiops/identity') {
        const token = req.headers['x-aiops-delegation'] ?? req.headers['user'];
        if (!identityValid || revokedSubjects.has(String(token))
          || (token !== 'user-one' && token !== 'user-one-new' && token !== 'user-two'
            && token !== 'test-operator')) {
          res.statusCode = 401;
          res.end('{}');
          return;
        }
        res.end(
          JSON.stringify(
            {
              status: 0,
              data: {
                uid: token === 'user-two' ? 2 : 1,
                username: token === 'user-one' ? 'operator' : 'auditor',
                role: token === 'user-one' ? 1 : 3,
                manageConsole: consoleAdmin && token === 'user-one',
              },
            },
          ),
        );
        return;
      }
      if (req.url === '/mcp') {
        const token = typeof req.headers.user === 'string' ? req.headers.user : undefined;
        mcpHeaders.push({
          authorization: req.headers.authorization,
          user: token,
        });
        if (!identityValid || revokedSubjects.has(String(token))
          || (token !== 'user-one' && token !== 'user-one-new' && token !== 'user-two'
            && token !== 'test-operator')) {
          res.statusCode = 401;
          res.end('{}');
          return;
        }
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        req.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString()) as {
            params?: { name?: string }
          };
          const result = body.params?.name === 'list_assets'
            ? { structuredContent: [{ id: 1, name: 'node-a', ip: '10.0.0.1' }] }
            : { structuredContent: { output: '[exit=0]', exit_code: 0 } };
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
        });
        return;
      }
      if (req.url === '/api/aiops/health') {
        res.end('{"ok":true}');
      }
      else {
        res.statusCode = 404;
        res.end();
      }
    },
  );
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const address = upstream.address();
  if (!address || typeof address === 'string') {
    throw new Error('missing upstream address');
  }
  cleanups.push(async () => {
    await new Promise<void>((resolve) => {
      upstream.close(() => {
        resolve();
      });
      upstream.closeAllConnections();
    });
  });
  const attached: string[] = [];
  const workspacePaths: string[] = [];
  const ctx = new Context();
  ctx.provide('agents', { get: () => undefined } as never);
  ctx.provide('tools', {} as never);
  ctx.provide('approval', { request: vi.fn(), respond: vi.fn(() => true) } as never);
  ctx.provide(
    'aiopsMcpController',
    {
      restoreConnections: async () => { },
      setManagementUser: () => { },
      setManagementEndpoint: () => { },
      setInteractiveIdentityResolver: () => { },
      allowsTool: () => false,
      mountForAgent: async () => { },
    } as never,
  );
  const gatewayInvoke = vi.fn(async (_request: { peer: PeerScope }) => ({ accepted: true }));
  ctx.provide('typertGateway', {
    invoke: gatewayInvoke,
    stream: async (request: { args: { request: { address: { sessionId: string } } } }) => {
      if (staleNativeOwner && request.args.request.address.sessionId === 'stale-native') {
        throw new RemoteError('session/not-found', 'session "stale-native" not found', { sessionId: SessionId('stale-native') });
      }
      return {
        [Symbol.asyncIterator]: async function* () {
          yield {
            type: 'snapshot',
            header: {
              version: 1,
              id: request.args.request.address.sessionId,
              createdAt: 1,
              cwd: '/native',
              isSeeded: false,
            },
            cursor: 0,
            records: approvalEvents.map((event, index) => ({ event: { ...event, seq: index } })),
            hasMore: false,
          };
        },
      };
    },
  } as never);
  ctx.provide(
    'workspaceRegistry',
    {
      create: async (path: string, title: string) => {
        workspacePaths.push(path, title);
        return {
          id: 'platform-workspace',
          title,
          setTitle: async () => { },
          attachSession: async (id: string) => {
            if (!attached.includes(id)) {
              attached.push(id);
            }
          },
        };
      },
    } as never,
  );
  const connection = new HostConnectionService(
    ctx,
    ['localhost:3080'],
    { isAuthenticated: () => isolated, authenticateApi: () => undefined } as never,
  );
  new RemoteAccessService(ctx);
  const web = ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 });
  await web;
  const credentials = ctx.plugin(
    LocalCredentialProvider,
    { path: join(home, 'credentials.yaml'), watch: false },
  );
  await credentials;
  const relayCtx = isolated ? ctx.isolate('webServer') : ctx;
  const relayWeb = isolated
    ? relayCtx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    : undefined;
  await relayWeb;
  const plugin = relayCtx.plugin(
    { Config, apply, inject },
    {
      nativeExecutionEnabled,
      browserTarget,
      consoleAdminUsers: consoleAdmin ? ['user-one'] : [],
      platformOrigin: healthy ? `http://127.0.0.1:${address.port}` : 'http://127.0.0.1:1',
      dshRoot: process.cwd(),
      sessionCwd: process.cwd(),
      historyPath: join(home, 'history.json'),
      consoleTarget: 'http://127.0.0.1:3080/',
      gatewayAuthTokens: gatewayTokens,
      ...platformSettings,
    },
  );
  await plugin;
  cleanups.push(async () => {
    await plugin.dispose();
    await relayWeb?.dispose();
    await credentials.dispose();
    await web.dispose();
    await ctx.fiber.dispose();
  });

  function userFetch(url: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set('Authorization', 'Bearer gateway-secret');
    headers.set('user', 'test-operator');
    if (url.endsWith('/api/aiops/chat') && typeof init.body === 'string') {
      const payload = JSON.parse(init.body) as Record<string, unknown>;
      if (payload.user === undefined) {
        payload.user = 'test-operator';
      }
      return fetch(url, { ...init, headers, body: JSON.stringify(payload) });
    }
    return fetch(url, { ...init, headers });
  }
  return {
    origin: `http://127.0.0.1:${relayCtx.webServer.port}`,
    upstreamOrigin: `http://127.0.0.1:${address.port}`,
    mcpHeaders,
    home,
    plugin,
    attached,
    workspacePaths,
    userFetch,
    connection,
    ctx,
    gatewayInvoke,
    revokeSubject: (subject: string) => {
      revokedSubjects.add(subject);
    },
    revokeIdentity: () => {
      identityValid = false;
    },
  };
}
it('reports only local Gateway health without contacting the upstream', async () => {
  const { origin } = await fixture(false);
  const response = await fetch(`${origin}/health`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true, gateway: 'gateway' });
});
it('checks only platform health without credentials or MCP initialization', async () => {
  const { ctx, upstreamOrigin, mcpHeaders } = await fixture(true, undefined, true);
  const response = await fetch(
    `http://127.0.0.1:${ctx.webServer.port}/api/platform-proxy/health`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ origin: upstreamOrigin }),
    },
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 0 });
  expect(mcpHeaders).toEqual([]);
});
it(
  'reports a missing Copilot message without changing the HTTP protocol',
  async () => {
    const { origin, userFetch } = await fixture();
    const response = await userFetch(
      `${origin}/api/aiops/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user: 'test-operator' }),
      },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: -1, msg: 'Gateway异常：缺少 message' });
  },
);
it('accepts the generic user header on private Gateway routes', async () => {
  const { origin } = await fixture();
  const response = await fetch(`${origin}/api/aiops/sessions`, {
    headers: { Authorization: 'Bearer gateway-secret', user: 'test-operator' },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 0, msg: '', data: [] });
});
it('lists pending native approvals without historical solution receipts', async () => {
  const { origin, userFetch } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {},
    [{
      type: 'approval/asked', time: 2,
      data: { id: 'approval-pending', toolName: 'mcp__ops__run_script', callId: 'call-pending', reason: '执行空操作' },
    }],
  );
  const response = await userFetch(`${origin}/api/aiops/approvals`);
  const body = await response.json() as { data: Array<Record<string, unknown>> };
  expect(body.data).toHaveLength(1);
  expect(body.data[0]).toMatchObject({ id: 'call-pending', status: 'pending' });
  const other = await fetch(`${origin}/api/aiops/approvals`, {
    headers: { Authorization: 'Bearer gateway-secret', user: 'user-two' },
  });
  const otherReply = await other.json() as { data?: unknown[] };
  expect(otherReply.data).toEqual([]);
  expect((await userFetch(`${origin}/api/aiops/solutions`)).status).toBe(404);
});
it('skips only missing native sessions when projecting approvals', async () => {
  const { origin, userFetch } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {},
    [{
      type: 'approval/asked', time: 2,
      data: { id: 'approval-pending', toolName: 'mcp__ops__run_script', callId: 'call-pending' },
    }],
    true,
  );
  const response = await userFetch(`${origin}/api/aiops/approvals`);
  const body = await response.json() as { status: number; data: Array<Record<string, unknown>> };
  expect(body.status).toBe(0);
  expect(body.data).toHaveLength(1);
  expect(body.data[0]).toMatchObject({ id: 'call-pending', status: 'pending' });
});
it('keeps valid history when a persisted native owner points to a missing session', async () => {
  const { origin, userFetch } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {}, [], true,
  );
  const response = await userFetch(`${origin}/api/aiops/sessions`);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 0, data: [{ id: 'persisted-native' }] });
});
it('replays an owned native session when the platform omits user on the history GET', async () => {
  const { origin } = await fixture(true, undefined, true, 1, true);
  const admitted = await fetch(`${origin}/api/aiops/sessions`, {
    headers: { Authorization: 'Bearer gateway-secret', user: 'test-operator' },
  });
  expect(admitted.status).toBe(200);
  const response = await fetch(`${origin}/api/aiops/session?sessionId=persisted-native&includeEvents=1&format=json`, {
    headers: { Authorization: 'Bearer gateway-secret' },
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    status: 0,
    sessionId: 'persisted-native',
    live: true,
    resumable: true,
    continueHint: { body: { user: 'test-operator' } },
  });
});
it('lists an empty Copilot session history before the first prompt', async () => {
  const { origin, userFetch } = await fixture();
  const response = await userFetch(`${origin}/api/aiops/sessions`);
  expect(await response.json()).toEqual({ status: 0, msg: '', data: [] });
});
it(
  'builds real diagnosis counters and recent reports from persisted sessions',
  async () => {
    const now = Date.now();
    const old = now - 400 * 24 * 60 * 60 * 1000;
    const { origin, userFetch } = await fixture(true, [
      {
        id: 'current', title: '节点负载过高', lastActiveAt: now - 5000,
        messages: [
          { who: 'user', text: 'dev-node-1 负载过高', time: now - 10_000 },
          { who: 'agent', text: '异常进程占用 CPU', time: now - 9000, finishedAt: now - 6000 },
        ],
      },
      {
        id: 'legacy', title: '旧格式诊断', lastActiveAt: now - 15_000,
        messages: [
          { who: 'user', text: '旧格式诊断', time: now - 20_000 },
          { who: 'agent', text: '使用最后活跃时间的结论', time: now - 19_000 },
        ],
      },
      {
        id: 'old', title: '历史问题', lastActiveAt: old,
        messages: [{ who: 'user', text: '历史问题', time: old }],
      },
    ]);
    const response = await userFetch(`${origin}/api/aiops/overview`);
    const body = await response.json() as {
      data: {
        monthlySessions: number
        averageDurationMs: number | null
        totalSessions: number
        activeSessions: number
        recent: Array<{
          id: string
          durationMs: number | null
          conclusion: string
          active: boolean
        }>
      }
    };
    expect(body.data.monthlySessions).toBe(2);
    expect(body.data.averageDurationMs).toBe(4500);
    expect(body.data.totalSessions).toBe(3);
    expect(body.data.activeSessions).toBe(0);
    expect(body.data.recent[0]).toMatchObject(
      { id: 'current', durationMs: 4000, conclusion: '异常进程占用 CPU', active: false },
    );
    expect(body.data.recent[1]).toMatchObject({ id: 'legacy', durationMs: 5000 });
    expect(body.data.recent[2]?.durationMs).toBeNull();
  },
);
it('validates the session id on Copilot cancellation', async () => {
  const { origin, userFetch } = await fixture();
  const response = await userFetch(`${origin}/api/aiops/cancel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  expect(await response.json()).toEqual({ status: -1, msg: 'Gateway异常：缺少 sessionId' });
});
it(
  'registers the platform workspace and accounts persisted Copilot history',
  async () => {
    const { origin, attached, workspacePaths, userFetch } = await fixture(true, [{
      id: 'copilot-history', title: 'Existing diagnosis', lastActiveAt: Date.now(),
      messages: [{ who: 'user', text: 'diagnose', time: Date.now() }],
    }]);
    expect(workspacePaths).toEqual([]);
    expect(attached).toEqual([]);
    await userFetch(`${origin}/api/aiops/sessions`);
    expect(attached).toEqual([]);
    expect(workspacePaths).toEqual([process.cwd(), '平台运维']);
  },
);
it(
  'uses only the configured Gateway Bearer token and rejects the legacy delegation header',
  async () => {
    const { origin } = await fixture(
      true,
      undefined,
      false,
      1,
      false,
      false,
      false,
      ['gateway-secret'],
    );
    const missing = await fetch(`${origin}/api/aiops/sessions`);
    expect(missing.status).toBe(401);
    expect(missing.headers.get('www-authenticate')).toBe('Bearer');
    const legacy = await fetch(
      `${origin}/api/aiops/sessions`,
      { headers: { 'X-AIOps-Delegation': 'user-one' } },
    );
    expect(legacy.status).toBe(401);
    const accepted = await fetch(
      `${origin}/api/aiops/sessions`,
      { headers: { Authorization: 'Bearer gateway-secret', 'user': 'test-operator' } },
    );
    expect(accepted.status).toBe(200);
  },
);
it(
  'requires a plaintext platform user for external chat',
  async () => {
    const { origin } = await fixture(
      true,
      undefined,
      false,
      1,
      false,
      false,
      false,
      ['gateway-secret'],
    );
    const response = await fetch(
      `${origin}/api/aiops/chat`,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer gateway-secret', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'diagnose' }),
      },
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: -1, msg: '缺少或非法 user' });
  },
);
it(
  'denies missing and forged user credentials on every private endpoint',
  async () => {
    const { origin } = await fixture();
    for (const path of [
      'chat',
      'sessions',
      'overview',
      'session',
      'cancel',
      'approvals/x/executions',
    ]) {
      for (const token of ['', 'forged']) {
        const response = await fetch(
          `${origin}/api/aiops/${path}`,
          { headers: { 'X-AIOps-Delegation': token } },
        );
        expect(response.status).toBe(401);
      }
    }
  },
);
it(
  'does not expose another users persisted conversations',
  async () => {
    const { origin, userFetch } = await fixture(
      true,
      [{ id: 'private-one', title: 'private diagnosis', lastActiveAt: Date.now(), messages: [] }],
    );
    const own = await (await userFetch(
      `${origin}/api/aiops/sessions`,
    )).json() as {
      data: unknown[]
    };
    expect(own.data).toHaveLength(1);
    const other = await (await fetch(
      `${origin}/api/aiops/sessions`,
      { headers: { Authorization: 'Bearer gateway-secret', 'user': 'user-two' } },
    )).json() as { data: unknown[] };
    expect(other.data).toEqual([]);
    const detail = await (await fetch(
      `${origin}/api/aiops/session?id=private-one`,
      { headers: { Authorization: 'Bearer gateway-secret', 'user': 'user-two' } },
    )).json() as { data: unknown };
    expect(detail.data).toBeNull();
  },
);
it(
  'rejects cross-user chat before committing an SSE response',
  async () => {
    const { origin } = await fixture(
      true,
      [{ id: 'private-one', title: 'private', lastActiveAt: Date.now(), messages: [] }],
    );
    const response = await fetch(
      `${origin}/api/aiops/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer gateway-secret' },
        body: JSON.stringify({ sessionId: 'private-one', message: 'resume', user: 'user-two' }),
      },
    );
    expect(response.status).toBe(403);
    expect(response.headers.get('content-type')).toContain('application/json');
  },
);
it(
  'serializes simultaneous first requests for the same user',
  async () => {
    const { origin, userFetch } = await fixture(
      true,
      [{ id: 'owned', title: 'owned', lastActiveAt: Date.now(), messages: [] }],
    );
    const replies = await Promise.all(Array.from({ length: 8 }, async () => {
      const response = await userFetch(`${origin}/api/aiops/sessions`);
      expect(response.status).toBe(200);
      return await response.json() as { data: Array<{ id: string }> };
    }));
    for (const reply of replies) {
      expect(reply.data.map(session => session.id)).toEqual(['owned']);
    }
  },
);
it(
  'keeps ACP-owned history out of the native executor and releases the veto on unload',
  async () => {
    const { origin, ctx, plugin, userFetch } = await fixture(
      true,
      [{ id: 'external-execution', title: 'owned', lastActiveAt: Date.now(), messages: [] }],
      true,
    );
    await userFetch(`${origin}/api/aiops/sessions`);
    await expect(ctx.serial('api-session/activating', SessionId('external-execution')))
      .rejects.toMatchObject({ code: 'session/agent-busy' });
    await expect(ctx.serial('api-session/activating', SessionId('ordinary-native'))).resolves.toBeUndefined();
    await plugin.dispose();
    await expect(ctx.serial('api-session/activating', SessionId('external-execution'))).resolves.toBeUndefined();
  },
);
it(
  'reserves persisted ACP identities before any user authenticates after restart',
  async () => {
    const { ctx } = await fixture(true, [
      { id: 'cold-user-two', title: 'private', lastActiveAt: Date.now(), messages: [] },
    ], true, 2);
    await expect(ctx.serial('api-session/activating', SessionId('cold-user-two')))
      .rejects.toMatchObject({ code: 'session/agent-busy' });
    await expect(ctx.serial('api-session/activating', SessionId('unrelated-native'))).resolves.toBeUndefined();
  },
);
it(
  'installs the native ownership guard in the gateway before any browser authenticates',
  async () => {
    const { ctx, plugin } = await fixture(true, undefined, true, 1, true);
    await expect(ctx.serial('api-session/activating', SessionId('persisted-native'))).rejects.toThrow(
      'Verified platform delegation is required',
    );
    await plugin.dispose();
    await expect(ctx.serial('api-session/activating', SessionId('persisted-native'))).resolves.toBeUndefined();
  },
);
it(
  'restores a mapped local account without requiring an external platform delegation',
  async () => {
    const { ctx } = await fixture(
      true, undefined, true, 1, true, false, false, ['gateway-secret'], '',
      { localPlatformUsers: { admin: 'test-operator' } },
    );
    await expect(ctx.serial('api-session/activating', SessionId('persisted-native'))).resolves.toBeUndefined();
  },
);
it(
  'restores an externally created session for the same DSH-local platform account',
  async () => {
    const { ctx, home } = await fixture(
      true, undefined, true, 1, true, false, false, ['gateway-secret'], '',
      { localPlatformUsers: { admin: 'test-operator' } },
    );
    const { ExternalUserIds } = await import('../src/external-identity.ts');
    const ids = await ExternalUserIds.open(join(home, 'external-user-ids.json'));
    expect(await ids.assign('test-operator')).toBe(1);
    expect(await ids.assign('dsh-local:admin')).toBe(2);
    const next = vi.fn(async () => ({ accepted: true as const }));
    await ctx.waterfall('api-session/prompting', {
      invocation: {
        request: { namespace: 'session', method: 'prompt', args: {} },
        service: 'sessionController',
        peer: {
          id: 'local-admin' as never, ctx, principal: { kind: 'owner', username: 'admin' },
          signal: new AbortController().signal, interactions: 'none', dispose: async () => { },
        },
        signal: new AbortController().signal,
        uplink: <T>() => ({ async *[Symbol.asyncIterator](): AsyncGenerator<T> { } }),
      },
      request: {
        sessionId: SessionId('persisted-native'), requestId: 'local-continue' as never,
        mode: 'queue', content: [{ type: 'text', text: 'continue' }],
      },
    }, next);
    await expect(ctx.serial('api-session/activating', SessionId('persisted-native'))).resolves.toBeUndefined();
  },
);
it(
  'rejects unsupported native per-request modes before opening SSE',
  async () => {
    const { origin, userFetch } = await fixture(true, undefined, false, 1, true, true);
    const response = await userFetch(
      `${origin}/api/aiops/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          { message: 'diagnose', user: 'test-operator', sandboxMode: 'danger-full-access' },
        ),
      },
    );
    expect(response.status).toBe(409);
    expect(response.headers.get('content-type')).toContain('application/json');
  },
);
it(
  'returns native Gateway admission failures as SSE errors, not a second HTTP response',
  async () => {
    const { origin, userFetch, ctx } = await fixture(true, undefined, false, 1, true, true);
    const invoke = vi.fn(async () => {
      throw new Error('native admission denied');
    });
    Object.assign(ctx.typertGateway, { invoke });
    const response = await userFetch(
      `${origin}/api/aiops/chat`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'diagnose', user: 'test-operator' }),
      },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(await response.text()).toContain(
      `event: error${String.fromCharCode(10)}data: {"message":"native admission denied"}`,
    );
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining(
        {
          peer: expect.objectContaining<Partial<PeerScope>>(
            { principal: { kind: 'platform-user', uid: 1 } },
          ) as PeerScope,
          method: 'create',
        },
      ),
    );
  },
);
it(
  'cancels an owned native diagnosis through the admitted user Gateway, not the ACP pool',
  async () => {
    const { origin, userFetch, gatewayInvoke } = await fixture(
      true,
      undefined,
      false,
      1,
      true,
      true,
    );
    const response = await userFetch(
      `${origin}/api/aiops/cancel`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: 'persisted-native' }),
      },
    );
    expect(await response.json()).toEqual({ status: 0, msg: 'success' });
    expect(gatewayInvoke).toHaveBeenCalledExactlyOnceWith(
      {
        peer: expect.objectContaining<Partial<PeerScope>>(
          { principal: { kind: 'platform-user', uid: 1 } },
        ) as PeerScope,
        namespace: 'session',
        method: 'cancel',
        args: { request: { sessionId: 'persisted-native' } },
      },
    );
    const withoutUser = await fetch(`${origin}/api/aiops/cancel`, {
      method: 'POST',
      headers: { Authorization: 'Bearer gateway-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: 'persisted-native' }),
    });
    expect(withoutUser.status).toBe(200);
    const foreign = await fetch(
      `${origin}/api/aiops/cancel`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer gateway-secret',
          'user': 'user-two',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionId: 'persisted-native' }),
      },
    );
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toMatchObject({ status: -1 });
    expect(gatewayInvoke).toHaveBeenCalledTimes(2);
  },
);
it(
  'grants only admitted native users their workspace and owned sessions, then revokes on unload',
  async () => {
    const { origin, userFetch, ctx, plugin } = await fixture(
      true,
      undefined,
      false,
      1,
      true,
      true,
    );
    const principal = { kind: 'platform-user' as const, uid: 1 };
    const workspace = { kind: 'workspace' as const, id: 'platform-workspace' as never };
    const own = { kind: 'session' as const, id: SessionId('persisted-native') };
    function decide(action: string, resource: typeof workspace | typeof own) {
      return ctx.remoteAccess.decide({
        principal, action: action as `${string}/${string}`, resources: [resource],
      }).kind;
    }
    expect(decide('session/create', workspace)).toBe('deny');
    await userFetch(`${origin}/api/aiops/sessions`);
    expect(decide('session/create', workspace)).toBe('allow');
    expect(decide('workspace/follow', workspace)).toBe('allow');
    for (const action of [
      'session/prompt',
      'session/cancel',
      'session/page',
      'session/follow',
      'session/projections',
    ]) {
      expect(decide(action, own)).toBe('allow');
    }
    expect(decide('session/prompt', { kind: 'session', id: SessionId('foreign') })).toBe('deny');
    expect(decide('session/create', { kind: 'workspace', id: 'foreign-workspace' as never }))
      .toBe(
        'deny',
      );
    expect(
      ctx.remoteAccess.decide({ principal, action: 'mcp/list', resources: [{ kind: 'global' }] }).kind,
    ).toBe(
      'deny',
    );
    await plugin.dispose();
    expect(decide('session/create', workspace)).toBe('deny');
    expect(decide('session/prompt', own)).toBe('deny');
  },
);
it(
  'exchanges backend-authenticated subjects for one-use scoped browser sessions',
  async () => {
    const { origin, connection, ctx, revokeIdentity } = await fixture(
      true,
      undefined,
      false,
      1,
      false,
      true,
      true,
      ['gateway-secret'],
      'http://localhost:3080/',
    );
    const issue = await fetch(
      `${origin}/api/aiops/browser-session`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer gateway-secret',
          'user': 'user-one',
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
    const reply = await issue.json() as { status: number; data: { url: string } };
    expect(reply.status).toBe(0);
    const entryURL = new URL(reply.data.url);
    expect(entryURL.pathname).toBe('/platform-entry');
    const web = ctx.webServer;
    const entered = await fetch(
      `http://127.0.0.1:${web.port}${entryURL.pathname}${entryURL.search}`,
      { redirect: 'manual' },
    );
    expect(entered.status).toBe(302);
    const cookie = entered.headers.get('set-cookie')?.split(';')[0];
    if (cookie === undefined) {
      throw new Error('Browser entry did not issue a session cookie');
    }
    expect(entered.headers.get('set-cookie')).toContain('HttpOnly');
    expect(
      (await fetch(
        `http://127.0.0.1:${web.port}${entryURL.pathname}${entryURL.search}`,
        { redirect: 'manual' },
      )).status,
    ).toBe(
      401,
    );
    const admission = connection.admit({ headers: { host: 'localhost:3080', cookie } });
    expect('peer' in admission).toBe(true);
    if ('peer' in admission) {
      expect(admission.peer.principal.kind).toBe('platform-user');
      expect(admission.peer.principal.kind === 'platform-user' && admission.peer.principal.uid).toBe(1);
    }
    const indexRequest = new IncomingMessage(new Socket());
    indexRequest.headers.cookie = cookie;
    const index = web.renderIndex(
      '<html><head></head><body></body></html>',
      indexRequest,
    );
    expect(index).toContain('__DSH_PLATFORM_AUTH_ORIGIN__');
    expect(index).toContain('\"owner\":false');
    const ownIdentity = await fetch(
      `http://127.0.0.1:${web.port}/platform-auth/identity`,
      { method: 'POST', headers: { cookie, Origin: 'http://localhost:3080' }, body: '{}' },
    );
    const identity = await ownIdentity.json() as {
      result?: { ok?: boolean; value?: { name?: string } }
    };
    expect(identity.result?.ok).toBe(true);
    expect(identity.result?.value?.name).toBe('user-one');
    expect(
      (await fetch(
        `http://127.0.0.1:${web.port}/platform-auth/identity`,
        { method: 'POST', headers: { cookie, Origin: 'https://foreign.test' } },
      )).status,
    ).toBe(
      403,
    );
    const anonymous = connection.admit({ headers: { host: 'localhost:3080' } });
    expect('rejection' in anonymous).toBe(true);
    if ('rejection' in anonymous) {expect(anonymous.rejection).toBe(401);}
    revokeIdentity();
    const revoked = await fetch(
      `http://127.0.0.1:${web.port}/platform-auth/identity`,
      { method: 'POST', headers: { cookie }, body: '{}' },
    );
    expect(revoked.status).toBe(401);
    expect('rejection' in connection.admit({ headers: { host: 'localhost:3080', cookie } }))
      .toBe(
        true,
      );
  },
);
it(
  'uses the single native executor for verified browser diagnosis and management',
  async () => {
    const { origin, ctx } = await fixture(
      true,
      undefined,
      false,
      1,
      false,
      false,
      true,
      ['gateway-secret'],
      'http://localhost:3080/',
    );
    const response = await fetch(
      `${origin}/api/aiops/browser-session`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer gateway-secret',
          'user': 'user-one',
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
    const reply = await response.json() as { data: { url: string } };
    const entry = new URL(reply.data.url);
    await fetch(
      `http://127.0.0.1:${ctx.webServer.port}${entry.pathname}${entry.search}`,
      { redirect: 'manual' },
    );
    const principal = { kind: 'platform-user' as const, uid: 1 };
    for (const action of ['session/list', 'session/search', 'aiopsAgents/list', 'aiopsMcp/list']) {
      expect(
        ctx.remoteAccess.decide(
          {
            principal,
            action: action as `${string}/${string}`,
            resources: [{ kind: 'global' }],
          },
        ).kind,
      ).toBe(
        'allow',
      );
    }
    expect(
      ctx.remoteAccess.decide(
        {
          principal,
          action: 'session/create',
          resources: [{ kind: 'workspace', id: 'platform-workspace' as never }],
        },
      ).kind,
    ).toBe(
      'allow',
    );
    expect(
      ctx.remoteAccess.decide(
        {
          principal: { kind: 'platform-user', uid: 2 },
          action: 'aiopsAgents/list',
          resources: [{ kind: 'global' }],
        },
      ).kind,
    ).toBe(
      'deny',
    );
  },
);
it(
  'uses the requesting login instead of an expired login belonging to the same uid',
  async () => {
    const { origin, ctx, gatewayInvoke, revokeSubject } = await fixture(
      true,
      undefined,
      false,
      1,
      false,
      true,
      false,
      ['gateway-secret'],
      'http://localhost:3080/',
    );
    const headers = (subject: string) => ({
      Authorization: 'Bearer gateway-secret',
      'user': subject,
      'Content-Type': 'application/json',
    });
    await fetch(`${origin}/api/aiops/sessions`, { headers: headers('user-one') });
    revokeSubject('user-one');
    gatewayInvoke.mockImplementation(async (request) => {
      await ctx.waterfall('api-session/creating', {
        invocation: { peer: request.peer } as never,
        request: { workspaceId: 'platform-workspace' as never },
      }, async () => {
        throw new Error('verified current login');
      });
      return { accepted: true };
    });
    const response = await fetch(
      `${origin}/api/aiops/chat`,
      {
        method: 'POST',
        headers: headers('user-one-new'),
        body: JSON.stringify({ user: 'user-one-new', message: 'diagnose' }),
      },
    );
    const events = await response.text();
    expect(events).toContain('verified current login');
    expect(events).not.toContain('Platform identity rejected');
  },
);
it(
  'binds browser execution to its own admitted login and rejects a copied principal',
  async () => {
    const { origin, ctx, connection, revokeSubject } = await fixture(
      true,
      undefined,
      false,
      1,
      false,
      true,
      false,
      ['gateway-secret'],
      'http://localhost:3080/',
    );

    async function admit(subject: string) {
      const issued = await fetch(
        `${origin}/api/aiops/browser-session`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer gateway-secret',
            'user': subject,
            'Content-Type': 'application/json',
          },
          body: '{}',
        },
      );
      const reply = await issued.json() as { data: { url: string } };
      const url = new URL(reply.data.url);
      const entered = await fetch(
        `http://127.0.0.1:${ctx.webServer.port}${url.pathname}${url.search}`,
        { redirect: 'manual' },
      );
      const cookie = entered.headers.get('set-cookie')?.split(';')[0];
      if (cookie === undefined) {
        throw new Error('Browser entry did not issue a session cookie');
      }
      const admission = connection.admit({ headers: { host: 'localhost:3080', cookie } });
      if (!('peer' in admission)) {
        throw new Error('browser not admitted');
      }
      return admission.peer;
    }
    const oldPeer = await admit('user-one');
    revokeSubject('user-one');
    const currentPeer = await admit('user-one-new');
    const create = (peer: PeerScope) => ctx.waterfall(
      'api-session/creating',
      { invocation: { peer } as never, request: { workspaceId: 'platform-workspace' as never } },
      async () => ({ sessionId: SessionId('browser-created') }),
    );
    await expect(create(currentPeer)).resolves.toEqual({ sessionId: 'browser-created' });
    await expect(create(oldPeer)).rejects.toThrow('Platform identity rejected');
    const copied = connection.createPeer(
      { principal: { kind: 'platform-user', uid: 1 }, interactions: 'none' },
    );
    await expect(create(copied)).rejects.toThrow('Gateway user is not admitted');
    await copied.dispose();
  },
);
it(
  'uses the configured platform workspace rather than a product-specific label',
  async () => {
    const { workspacePaths, origin, userFetch } = await fixture(
      true,
      undefined,
      false,
      1,
      false,
      false,
      false,
      ['gateway-secret'],
      '',
      { workspaceName: '调度平台诊断', mcpServerName: 'scheduler-tools', mcpPath: '/integration/mcp' },
    );
    await userFetch(`${origin}/api/aiops/sessions`);
    expect(workspacePaths).toEqual([process.cwd(), '调度平台诊断']);
  },
);
it(
  'rejects unverified subjects even with a valid Gateway service credential',
  async () => {
    const { origin } = await fixture();
    const response = await fetch(`${origin}/api/aiops/sessions`, {
      headers: { Authorization: 'Bearer gateway-secret', 'user': 'forged-subject' },
    });
    expect(response.status).toBe(400);
  },
);

it('approves a native request and reads its matching tool result', async () => {
  const { origin, userFetch, ctx } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {},
    [
      { type: 'tool/call', time: 1, data: { callId: 'call-done', name: 'mcp__ops__run_script', arguments: '{"asset_id":1,"script":"true"}' } },
      { type: 'approval/asked', time: 2, data: { id: 'approval-done', toolName: 'mcp__ops__run_script', callId: 'call-done' } },
      { type: 'approval/decided', time: 3, data: { id: 'approval-done', outcome: 'allowed-once' } },
      { type: 'tool/result', time: 4, data: { message: { source: { callId: 'call-done' }, isError: false, content: [{ type: 'text', text: 'ok' }] } } },
      { type: 'approval/asked', time: 5, data: { id: 'approval-pending', toolName: 'mcp__ops__run_script', callId: 'call-pending' } },
    ],
  );
  const detail = await userFetch(`${origin}/api/aiops/approvals/call-pending`);
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ status: 0, data: { id: 'call-pending', status: 'pending' } });
  const approved = await userFetch(`${origin}/api/aiops/approvals/call-pending/approve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: '确认执行' }),
  });
  expect(await approved.json()).toMatchObject({ status: 0, data: { id: 'call-pending', status: 'approved' } });
  expect(ctx.approval.respond).toHaveBeenCalledWith('call-pending', 'allowed-once');
  const executions = await userFetch(`${origin}/api/aiops/approvals/call-done/executions`);
  const executionBody = await executions.json() as { data: Array<Record<string, unknown>> };
  expect(executionBody.data).toHaveLength(1);
  expect(executionBody.data[0]).toMatchObject({ isError: false });
  const other = await fetch(`${origin}/api/aiops/approvals/call-done`, {
    headers: { Authorization: 'Bearer gateway-secret', 'user': 'user-two' },
  });
  expect(other.status).toBe(404);
});

it('answers existing platform permission cards through the same native approval', async () => {
  const { origin, userFetch, ctx } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {},
    [
      { type: 'approval/asked', time: 1, data: { id: 'approval-allow', toolName: 'mcp__ops__run_script', callId: 'call-allow' } },
      { type: 'approval/asked', time: 2, data: { id: 'approval-reject', toolName: 'mcp__ops__run_script', callId: 'call-reject' } },
    ],
  );
  const allowed = await userFetch(`${origin}/api/aiops/permission`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'call-allow', allow: true }),
  });
  expect(allowed.status).toBe(200);
  expect(await allowed.json()).toMatchObject({ status: 0, data: { id: 'call-allow', status: 'approved' } });
  expect(ctx.approval.respond).toHaveBeenCalledWith('call-allow', 'allowed-once');
  const rejected = await userFetch(`${origin}/api/aiops/permission`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'call-reject', allow: false }),
  });
  expect(rejected.status).toBe(200);
  expect(await rejected.json()).toMatchObject({ status: 0, data: { id: 'call-reject', status: 'rejected' } });
  expect(ctx.approval.respond).toHaveBeenCalledWith('call-reject', 'rejected');
  const foreign = await fetch(`${origin}/api/aiops/permission`, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer gateway-secret', 'user': 'user-two', 'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requestId: 'call-allow', allow: true }),
  });
  expect(foreign.status).toBe(404);
});

it('resolves a legacy permission proxy request from its unique pending call owner', async () => {
  const { origin, userFetch, ctx } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {},
    [{
      type: 'approval/asked', time: 1,
      data: { id: 'approval-legacy', toolName: 'mcp__ops__run_script', callId: 'call-legacy' },
    }],
  );
  await userFetch(`${origin}/api/aiops/approvals`);
  const response = await fetch(`${origin}/api/aiops/permission`, {
    method: 'POST',
    headers: { Authorization: 'Bearer gateway-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'call-legacy', allow: true }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 0, data: { id: 'call-legacy', status: 'approved' } });
  expect(ctx.approval.respond).toHaveBeenCalledWith('call-legacy', 'allowed-once');
  const unknown = await fetch(`${origin}/api/aiops/permission`, {
    method: 'POST',
    headers: { Authorization: 'Bearer gateway-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'call-unknown', allow: true }),
  });
  expect(unknown.status).toBe(400);
});

it('deduplicates rotated subjects belonging to the same native approval owner', async () => {
  const { origin, userFetch, ctx } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {},
    [{
      type: 'approval/asked', time: 1,
      data: { id: 'approval-rotated', toolName: 'mcp__ops__run_script', callId: 'call-rotated' },
    }],
  );
  await userFetch(`${origin}/api/aiops/approvals`);
  const rotated = await fetch(`${origin}/api/aiops/approvals`, {
    headers: { Authorization: 'Bearer gateway-secret', 'user': 'user-one' },
  });
  expect(rotated.status).toBe(200);
  const response = await fetch(`${origin}/api/aiops/permission`, {
    method: 'POST',
    headers: { Authorization: 'Bearer gateway-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: 'call-rotated', allow: true }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 0, data: { id: 'call-rotated', status: 'approved' } });
  expect(ctx.approval.respond).toHaveBeenCalledTimes(1);
  expect(ctx.approval.respond).toHaveBeenCalledWith('call-rotated', 'allowed-once');
});

it('returns an existing matching decision without settling or executing twice', async () => {
  const { origin, userFetch, ctx } = await fixture(
    true, undefined, false, 1, true, false, false, ['gateway-secret'], '', {},
    [
      { type: 'approval/asked', time: 1, data: { id: 'approval-done', toolName: 'mcp__ops__run_script', callId: 'call-done' } },
      { type: 'approval/decided', time: 2, data: { id: 'approval-done', outcome: 'allowed-once' } },
    ],
  );
  const response = await userFetch(`${origin}/api/aiops/approvals/call-done/approve`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 0, data: { id: 'call-done', status: 'approved' } });
  expect(ctx.approval.respond).not.toHaveBeenCalled();
});


it('returns the approved native session detail without the legacy data wrapper', async () => {
  const { origin, userFetch } = await fixture(
    true, undefined, false, 1, true, true, false, ['gateway-secret'], '', {},
    [
      {
        type: 'user/message', seq: 1, time: 100, surfaceOp: 'append',
        data: {
          id: 'u1', content: [{ type: 'text', text: 'diagnose node' }],
          source: { kind: 'user', rpcId: 'r1' },
        },
      },
      { type: 'turn/start', seq: 2, time: 150, data: { turn: 1 } },
      {
        type: 'assistant/message', seq: 3, time: 200, surfaceOp: 'append',
        data: { turn: 1, message: { content: [{ type: 'text', text: 'answer' }] } },
      },
      {
        type: 'session/title', seq: 3, time: 300,
        data: { title: 'Generated title', source: { kind: 'provider' }, messageSeqs: [1] },
      },
      { type: 'turn/end', seq: 4, time: 400, data: { turn: 1, reason: { kind: 'completed' } } },
    ],
  );
  const response = await userFetch(
    `${origin}/api/aiops/session?sessionId=persisted-native&includeEvents=1&format=json`,
  );
  expect(response.status).toBe(200);
  const payload = await response.json() as Record<string, unknown>;
  expect(payload).toMatchObject({
    status: 0,
    sessionId: 'persisted-native',
    title: 'Generated title',
    header: { id: 'persisted-native', cwd: '/native', origin: 'native' },
    live: true,
    resumable: true,
    eventCount: 5,
    continueHint: {
      method: 'POST', path: '/api/aiops/chat',
      body: {
        message: '<下一条用户输入>', sessionId: 'persisted-native', user: 'test-operator',
      },
    },
  });
  expect(payload.msg).toBeUndefined();
  expect(payload.data).toBeUndefined();
  expect(payload.messages).toEqual([
    { role: 'user', text: 'diagnose node', time: 100, seq: 0 },
    { role: 'assistant', text: 'answer', time: 200, seq: 2 },
  ]);
  expect(payload.events).toEqual([{ event: 'final', data: { text: 'answer' } }]);
});
