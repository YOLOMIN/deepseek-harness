import { createServer, IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Context } from '@deepseek-ai/cordis';
import { SessionId } from '@deepseek-ai/dsh-session/types';
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import { HostConnectionService } from '../../client/connection/src/rpc-host.ts';
import RemoteAccessService from '@deepseek-ai/dsh-api-remote-access';
import { LocalCredentialProvider } from '@deepseek-ai/dsh-credentials-local';
import WebServer from '@deepseek-ai/dsh-host-webserver';
import { Config, apply, inject } from '../src/index.ts';
import { parseExecActions, shouldPushSolution } from '../src/index.ts';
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
      JSON.stringify({ version: 1, sessions: [{ id: 'persisted-native', uid: 1 }] }),
      'utf8',
    );
  }
  cleanups.push(() => rm(home, { recursive: true, force: true }));
  const redeemed = new Set<string>();
  let identityValid = true;
  const revokedSubjects = new Set<string>();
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
        const token = req.headers['x-aiops-delegation'] ?? req.headers['x-scmms-user'];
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
      if (req.url === '/api/aiops/health') {
        res.end('{"status":0,"msg":"","data":{"service":"platform"}}');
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
  ctx.provide(
    'aiopsMcpController',
    {
      restoreConnections: async () => { },
      allowsTool: () => false,
      mountForAgent: async () => { },
    } as never,
  );
  const gatewayInvoke = vi.fn(async (_request: { peer: PeerScope }) => ({ accepted: true }));
  ctx.provide('typertGateway', { invoke: gatewayInvoke } as never);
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
    { isAuthenticated: () => true, authenticateApi: () => undefined } as never,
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
      identityPath: '/api/aiops/identity',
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
    headers.set('X-SCMMS-User', 'test-operator');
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
it(
  'reports upstream health through the isolated webServer',
  async () => {
    const { origin } = await fixture();
    const response = await fetch(`${origin}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, upstream: 200, gateway: 'gateway' });
  },
);
it(
  'reports an unavailable upstream instead of only reporting the local process healthy',
  async () => {
    const { origin } = await fixture(false);
    const response = await fetch(`${origin}/health`);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ ok: false });
  },
);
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
it(
  'rejects changes to the single executor sandbox mode',
  async () => {
    const { origin, userFetch } = await fixture();
    const response = await userFetch(
      `${origin}/api/aiops/mode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"sandboxMode":"read-only"}',
      },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ status: -1 });
  },
);
it('validates the session id on Copilot cancellation', async () => {
  const { origin, userFetch } = await fixture();
  const response = await userFetch(`${origin}/api/aiops/cancel`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  expect(await response.json()).toEqual({ status: -1, msg: 'Gateway异常：缺少 sessionId' });
});
describe(
  'parseExecActions',
  () => {
    const NL = String.fromCharCode(10);
    const fence = (body: string) => '```json exec_actions' + NL + body + NL + '```';
    const fenceJson = (body: string) => '```json' + NL + body + NL + '```';
    it(
      'parses the persona-styled exec_actions fenced block',
      () => {
        const plan = 'plan text' + NL + fence(
          '[{"node":"kylinsec","cmd":"uptime","reason":"baseline"},{"node":"kylinsec","cmd":"df -h"}]',
        );
        const actions = parseExecActions(plan);
        expect(actions).toHaveLength(2);
        expect(actions[0]).toEqual({ node: 'kylinsec', cmd: 'uptime', reason: 'baseline' });
        expect(actions[1]).toEqual({ node: 'kylinsec', cmd: 'df -h' });
      },
    );
    it(
      'accepts a bare fenced array and an exec_actions object form',
      () => {
        expect(parseExecActions(fenceJson('[{"node":"n1","cmd":"uptime"}]'))).toHaveLength(1);
        expect(parseExecActions(fenceJson('{"exec_actions":[{"node":"n1","cmd":"uptime"}]}')))
          .toHaveLength(
            1,
          );
      },
    );
    it(
      'drops invalid entries and returns an empty list when no block exists',
      () => {
        expect(parseExecActions('no fenced block')).toEqual([]);
        const actions = parseExecActions(
          fenceJson('[{"node":"","cmd":"x"},{"cmd":"y"},{"node":"n1","cmd":"uptime"}]'),
        );
        expect(actions).toEqual([{ node: 'n1', cmd: 'uptime' }]);
      },
    );
    it(
      'pushes only responses containing executable fault-remediation actions',
      () => {
        expect(shouldPushSolution('收到，连接正常。')).toBe(false);
        expect(shouldPushSolution(fence('[{"node":"n1","cmd":"uptime","reason":"检查节点"}]')))
          .toBe(
            true,
          );
      },
    );
  },
);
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
      { headers: { Authorization: 'Bearer gateway-secret', 'X-SCMMS-User': 'test-operator' } },
    );
    expect(accepted.status).toBe(200);
  },
);
it(
  'requires a sealed user body for external chat',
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
      'permission',
      'mode',
      'solutions/x/executions',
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
      { headers: { Authorization: 'Bearer gateway-secret', 'X-SCMMS-User': 'user-two' } },
    )).json() as { data: unknown[] };
    expect(other.data).toEqual([]);
    const detail = await (await fetch(
      `${origin}/api/aiops/session?id=private-one`,
      { headers: { Authorization: 'Bearer gateway-secret', 'X-SCMMS-User': 'user-two' } },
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
    const foreign = await fetch(
      `${origin}/api/aiops/cancel`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer gateway-secret',
          'X-SCMMS-User': 'user-two',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sessionId: 'persisted-native' }),
      },
    );
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toMatchObject({ status: -1 });
    expect(gatewayInvoke).toHaveBeenCalledTimes(1);
  },
);
it(
  'exposes the fixed native mode and rejects a pretend per-user mode switch',
  async () => {
    const { origin, userFetch } = await fixture(true, undefined, false, 1, false, true);
    const response = await userFetch(`${origin}/api/aiops/mode`);
    const initial = await response.json() as {
      data: {
        sandboxMode: string
        supportedModes: string[]
        mutable: boolean
      }
    };
    expect(initial.data).toMatchObject(
      { mutable: false, supportedModes: [initial.data.sandboxMode] },
    );
    const other = initial.data.sandboxMode === 'read-only'
      ? 'danger-full-access'
      : 'read-only';
    const rejected = await userFetch(
      `${origin}/api/aiops/mode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sandboxMode: other }),
      },
    );
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({ status: -1 });
    const unchanged = await userFetch(`${origin}/api/aiops/mode`);
    expect(await unchanged.json()).toEqual(initial);
    const accepted = await userFetch(
      `${origin}/api/aiops/mode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sandboxMode: initial.data.sandboxMode }),
      },
    );
    expect(await accepted.json()).toMatchObject(
      { status: 0, data: { mutable: false, sandboxMode: initial.data.sandboxMode } },
    );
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
    await userFetch(`${origin}/api/aiops/mode`);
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
          'X-SCMMS-User': 'user-one',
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
    expect('peer' in admission && admission.peer.principal).toEqual(
      { kind: 'platform-user', uid: 1 },
    );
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
    expect(await ownIdentity.json()).toMatchObject(
      { result: { ok: true, value: { name: 'operator' } } },
    );
    expect(
      (await fetch(
        `http://127.0.0.1:${web.port}/platform-auth/identity`,
        { method: 'POST', headers: { cookie, Origin: 'https://foreign.test' } },
      )).status,
    ).toBe(
      403,
    );
    expect(connection.admit({ headers: { host: 'localhost:3080' } })).toMatchObject(
      { rejection: 401 },
    );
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
          'X-SCMMS-User': 'user-one',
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
      'X-SCMMS-User': subject,
      'Content-Type': 'application/json',
    });
    await fetch(`${origin}/api/aiops/mode`, { headers: headers('user-one') });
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
            'X-SCMMS-User': subject,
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
      headers: { Authorization: 'Bearer gateway-secret', 'X-SCMMS-User': 'forged-subject' },
    });
    expect(response.status).toBe(400);
  },
);
