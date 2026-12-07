import { installNativePersona, NativeSessionOwnership, installNativeSessionExecution } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import type {} from '@deepseek-ai/dsh-aiops-agent-controller';
import { BrowserIntegration } from './browser-auth/platform-browser-session.ts';
import { NativeReceipts } from './solution-integration/receipt-store.ts';
import { NativeSolutions } from './solution-integration/completion-forwarder.ts';
import { readNativeHistory } from './session-adapter/history-projection.ts';
import { runNativeChat } from './session-adapter/chat-handler.ts';
import { configuredPlatform, PlatformWorkspaceLifecycle } from './platform-workspace.ts';
import { pushSolution } from './solutions.ts';
import type {} from '@deepseek-ai/dsh-api-gateway';
import type {} from '@deepseek-ai/dsh-api-remote-access';
import type {} from '@deepseek-ai/dsh-api-session-controller';
import { RemoteError, type PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import { SessionId } from '@deepseek-ai/dsh-session/types';
import type { Workspace } from '@deepseek-ai/dsh-workspace';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve, dirname, join } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-client-connection';
import type {} from '@deepseek-ai/dsh-host-webserver';
import z from '@deepseek-ai/schemastery';
import type {} from '@deepseek-ai/dsh-aiops-mcp-controller';
import { readLegacyHistory } from './legacy-history.ts';
import type { SseEvent } from './session-adapter/sse-event.ts';
import { authorizeGatewayRequest, externalUserFromBody } from './gateway-auth.ts';
import { ExternalUserIds, hasValidSubjectKey, probePlatformSubject, resolveExternalIdentity, sealExternalSubject } from './external-identity.ts';
import { UserSessionLifecycle } from './user-session-lifecycle.ts';

export { parseExecActions, shouldPushSolution } from './solutions.ts';

/** Deployment choices for the platform integration routes. */
export interface Config {
  workspaceName: string
  identityPath: string
  /** Subject validation strategy: platform identity endpoint or platform MCP probe. */
  identityMode: 'endpoint' | 'mcp'
  /** Platform MCP endpoint path used to validate subjects in mcp mode. */
  platformMcpPath: string
  /** Platform subject sealing key (64 hexadecimal characters), required in mcp mode. */
  userSubjectKey: string
  /** Platform login names granted DSH console management in mcp mode. */
  consoleAdminUsers: string[]
  browserTarget: string
  /** Base origin of the integrated platform, used by the health probe. Required per deployment. */
  platformOrigin: string
  /** Platform health endpoint path, appended to platformOrigin. */
  healthPath: string
  /** Platform solutions endpoint path receiving pushed plans, appended to platformOrigin. */
  solutionsPath: string
  /** Workspace used by native diagnosis sessions. */
  sessionCwd: string
  /** Persistent transcript path used for Copilot history replay. */
  historyPath: string
  /** Copilot 会话的沙箱模式：read-only 时写操作需人工确认后沙箱升级执行。 */
  sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access'
  /** Bearer token for the platform solutions API; empty disables the solution push. */
  platformBearerToken: string
  /** Solution push deadline in milliseconds; the platform host answers slowly under load. */
  solutionPushTimeoutMs: number
  /** Upstream health-check deadline in milliseconds. */
  requestTimeoutMs: number
  /** Static Bearer tokens accepted from every integrated platform caller. */
  gatewayAuthTokens: string[]
  /** Idle lifetime for an authenticated external user pool. */
  gatewayUserIdleTimeoutMs: number
  /** Exact tool names permitted in native platform diagnosis. */
  nativeAllowedTools: string[]
}
/** Validated deployment choices. */
export const Config = z.object(
  {
    workspaceName: z.string().min(1).default('平台运维'),
    identityPath: z.string().min(1).default('/api/aiops/identity'),
    identityMode: z.union(['endpoint', 'mcp']).default('endpoint'),
    platformMcpPath: z.string().min(1).default('/mcp'),
    userSubjectKey: z.string().default(''),
    consoleAdminUsers: z.array(z.string().min(1)).default([]),
    browserTarget: z.string().default(''),
    platformOrigin: z.string().pattern(/^https?:\/\/[^\s]+$/u),
    healthPath: z.string().min(1).default('/api/aiops/health'),
    solutionsPath: z.string().min(1).default('/api/aiops/solutions'),
    sessionCwd: z.string().min(1).default(process.cwd()),
    historyPath: z.string().min(1).default('.aiops-copilot-history.json'),
    sandboxMode: z.union(['read-only', 'workspace-write', 'danger-full-access'])
      .default(
        'workspace-write',
      ),
    platformBearerToken: z.string().default(''),
    solutionPushTimeoutMs: z.number().min(1000).max(120_000).default(60_000),
    requestTimeoutMs: z.number().min(1).max(120_000).default(3_000),
    gatewayUserIdleTimeoutMs: z.number() .min(60_000) .max(7 * 24 * 60 * 60_000)
      .default(
        8 * 60 * 60_000,
      ),
    gatewayAuthTokens: z.array(z.string().min(1)).min(1),
    nativeAllowedTools: z.array(z.string().min(1)).default([]),
  },
);
const MAX_BODY_BYTES = 64 * 1024;
const REQUEST_BODY = Symbol('dsh-request-body');
type RequestWithBody = IncomingMessage & { [REQUEST_BODY]?: Record<string, unknown> };

async function requestBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const request = req as RequestWithBody;
  if (request[REQUEST_BODY] !== undefined) {
    return request[REQUEST_BODY];
  }
  const value = await body(req);
  request[REQUEST_BODY] = value;
  return value;
}
/** Services required by the integration routes. */
export const inject = [
  'webServer',
  'credentials',
  'connection',
  'workspaceRegistry',
  'remoteAccess',
  'tools',
  'agents',
  'typertGateway',
  'aiopsMcpController',
];

function cors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-SCMMS-User');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(
    status,
    { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  );
  res.end(JSON.stringify(value));
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) {
      throw new Error('请求体过大');
    }
    chunks.push(chunk);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('请求必须为 JSON 对象');
  }
  return parsed as Record<string, unknown>;
}

/** Mount authenticated platform HTTP routes and compose the operations runtime. */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const allowedTools = config.nativeAllowedTools.length > 0
    ? config.nativeAllowedTools
    : ['subagent', 'send_message', 'todo_write'];
  const mcpController = ctx.get('aiopsMcpController');
  if (mcpController === undefined) {
    throw new Error('MCP management controller is required');
  }
  await mcpController.restoreConnections();

  function allowsManagedTool(name: string): boolean {
    return ctx.aiopsMcpController.allowsTool(name);
  }

  interface UserPool {
    uid: number
    token: string
    externalUser: string
    peer?: PeerScope
  }
  const externalUsers = new Map<string, UserPool>();
  if (config.identityMode === 'mcp' && !hasValidSubjectKey(config.userSubjectKey)) {
    throw new Error('identityMode=mcp 需要配置 64 位十六进制 userSubjectKey（平台 mcp_user_subject_key）');
  }
  const externalUserIds = await ExternalUserIds.open(
    join(dirname(resolve(config.historyPath)), 'external-user-ids.json'),
  );
  const lifecycle = new UserSessionLifecycle(
    config.gatewayUserIdleTimeoutMs,
    function evictIdleUser(subject) {
      const user = externalUsers.get(subject);
      if (user === undefined) {
        return;
      }
      externalUsers.delete(subject);
      ctx.remoteAccess.invalidate();
      void Promise.all([user.peer?.dispose()]).catch((error: unknown) => {
        ctx.logger.warn(`Gateway user cleanup failed: ${String(error)}`);
      });
    },
  );
  const requestUser = new AsyncLocalStorage<UserPool & { readonly peer: PeerScope }>();

  function current(): UserPool & { readonly peer: PeerScope; readonly external: boolean } {
    const value = requestUser.getStore();
    if (value === undefined) {
      throw new Error('需要用户委托授权');
    }
    return { ...value, peer: value.peer, external: true };
  }

  async function identity(
    subject: string,
  ): Promise<{ uid: number; username: string; role: number; manageConsole: boolean }> {
    if (config.identityMode === 'mcp') {
      return resolveExternalIdentity(config, subject, externalUserIds);
    }
    if (config.identityPath === '') {
      throw new Error('Platform identity endpoint is not configured');
    }
    const response = await fetch(
      `${config.platformOrigin}${config.identityPath}`,
      {
        headers: {
          Authorization: `Bearer ${config.platformBearerToken}`,
          'X-SCMMS-User': subject,
        },
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      },
    );
    const reply = await response.json() as {
      status?: number
      data?: { uid?: number; username?: string; role?: number; manageConsole?: boolean }
    };
    const data = reply.data;
    if (!response.ok
      || reply.status !== 0
      || data === undefined
      || typeof data.uid !== 'number'
      || !Number.isSafeInteger(data.uid)
      || data.uid <= 0
      || typeof data.username !== 'string'
      || typeof data.role !== 'number') {
      throw new Error('Platform identity rejected');
    }
    return {
      uid: data.uid,
      username: data.username,
      role: data.role,
      manageConsole: data.manageConsole === true,
    };
  }

  async function authorizeExternalUser(subject: string): Promise<UserPool> {
    let verified: Awaited<ReturnType<typeof identity>>;
    try {
      verified = await identity(subject);
    } catch (error) {
      const previous = externalUsers.get(subject);
      externalUsers.delete(subject);
      ctx.remoteAccess.invalidate();
      await previous?.peer?.dispose();
      throw error;
    }
    await ensurePlatformWorkspace();
    const existing = externalUsers.get(subject);
    if (existing !== undefined) {
      return existing;
    }
    const uid = verified.uid;
    const peer = ctx.connection.createPeer(
      { principal: { kind: 'platform-user', uid }, interactions: 'none' },
    );
    const user: UserPool = { uid, token: subject, externalUser: subject, peer };
    externalUsers.set(subject, user);
    ctx.remoteAccess.invalidate();
    return user;
  }
  const nativeReceipts = await NativeReceipts.open(
    join(dirname(resolve(config.historyPath)), 'native-solution-receipts.json'),
  );
  const nativeOwners = await NativeSessionOwnership.open(
    join(dirname(resolve(config.historyPath)), 'native-session-owners.json'),
  );
  const externalSessions = new Set<string>();
  const historyDirectory = join(dirname(resolve(config.historyPath)), 'users');
  const historyFiles = await readdir(historyDirectory, { withFileTypes: true }).catch(
    function handleFailure(error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    },
  );
  for (const file of historyFiles) {
    if (!file.isFile() || !/^[1-9]\d*\.json$/u.test(file.name)) {
      continue;
    }
    const history: unknown = JSON.parse(await readFile(join(historyDirectory, file.name), 'utf8'));
    if (!Array.isArray(history)) {
      throw new Error(`Invalid platform history: ${file.name}`);
    }
    for (const entry of history as unknown[]) {
      if (typeof entry !== 'object' || entry === null || !('id' in entry)
        || typeof entry.id !== 'string'
        || entry.id.trim() === '') {
        throw new Error(`Invalid platform history identity: ${file.name}`);
      }
      externalSessions.add(entry.id);
    }
  }
  ctx.on(
    'api-session/activating',
    function handleApiSessionActivating(sessionId) {
      if (!externalSessions.has(sessionId)) {
        return;
      }
      throw new RemoteError(
        'session/agent-busy',
        'This historical diagnosis uses the retired executor; start a new diagnosis to continue.',
        { reason: 'external platform executor owns this session' },
      );
    },
  );
  let workspace: Workspace | undefined;
  const platformWorkspace = new PlatformWorkspaceLifecycle(preparePlatformWorkspace);

  async function preparePlatformWorkspace(): Promise<Workspace> {
    const platform = configuredPlatform(ctx, config.platformOrigin);
    const title = platform?.name ?? config.workspaceName;
    const registered = await ctx.workspaceRegistry.create(resolve(config.sessionCwd), title);
    if (registered.title !== title) {
      await registered.setTitle(title);
    }
    workspace = registered;
    return registered;
  }

  async function ensurePlatformWorkspace(): Promise<Workspace> {
    return platformWorkspace.ensure();
  }

  async function syncPlatformIntegration(): Promise<void> {
    const descriptor = ctx.get('settings')?.describe().find(row => row.ns === 'ui-settings-account');
    const value = descriptor?.value;
    if (typeof value !== 'object' || value === null) return;
    const encoded: unknown = Reflect.get(value, 'operationsPlatformsJson');
    const defaultId: unknown = Reflect.get(value, 'defaultPlatformId');
    if (typeof encoded !== 'string') return;
    const parsed: unknown = JSON.parse(encoded);
    if (!Array.isArray(parsed)) throw new Error('Platform integration list must be an array');
    const selected = parsed.find(item => typeof item === 'object' && item !== null
      && Reflect.get(item, 'id') === defaultId) ?? parsed[0];
    if (typeof selected !== 'object' || selected === null) return;
    const loginUrl: unknown = Reflect.get(selected, 'loginUrl');
    const token: unknown = Reflect.get(selected, 'authToken');
    if (typeof loginUrl !== 'string' || typeof token !== 'string') return;
    config.platformOrigin = new URL(loginUrl).origin;
    config.platformBearerToken = token;
    if (token.trim() === '') return;
    await ensurePlatformWorkspace();
    ctx.remoteAccess.invalidate();
  }

  ctx.on('settings/document-updated', (namespace) => {
    if (namespace !== 'ui-settings-account') return;
    void syncPlatformIntegration().catch((error: unknown) => {
      ctx.logger.error(`Platform integration synchronization failed: ${String(error)}`);
    });
  });
  await syncPlatformIntegration().catch((error: unknown) => {
    ctx.logger.error(`Initial platform integration synchronization failed: ${String(error)}`);
  });
  const browser = config.browserTarget === '' ? undefined : new BrowserIntegration(
    ctx,
    {
      target: config.browserTarget,
      platformUrl: config.platformOrigin,
      publicPlatforms: function configuredPublicPlatforms() {
        const settings = ctx.get('settings');
        const descriptor = settings?.describe().find(row => row.ns === 'ui-settings-account');
        const value = descriptor?.value;
        if (typeof value !== 'object' || value === null) {
          return [];
        }
        const encoded: unknown = Reflect.get(value, 'operationsPlatformsJson');
        if (typeof encoded !== 'string') {
          return [];
        }
        const parsed: unknown = JSON.parse(encoded);
        const platforms: Array<{ name: string; loginUrl: string }> = [];
        if (Array.isArray(parsed)) {
          for (const item of parsed as unknown[]) {
            if (typeof item !== 'object' || item === null) {
              continue;
            }
            const name: unknown = Reflect.get(item, 'name');
            const loginUrl: unknown = Reflect.get(item, 'loginUrl');
            if (typeof name === 'string' && typeof loginUrl === 'string') {
              platforms.push({ name, loginUrl });
            }
          }
        }
        return platforms;
      },
      lifetimeMs: config.gatewayUserIdleTimeoutMs,
      identity,
      authorize: async function authorize(subject) {
        const user = await authorizeExternalUser(subject);
        return { uid: user.uid, subject };
      },
      owned: uid => nativeOwners.sessions(uid),
      diagnosis: async function diagnosis(peer, subject, payload) {
        if (peer.principal.kind !== 'platform-user' || typeof payload.sessionId !== 'string'
          || !nativeOwners.owns(SessionId(payload.sessionId), peer.principal.uid)) {
          throw new Error('Diagnosis access denied');
        }
        const history = await readNativeHistory(
          ctx,
          peer,
          SessionId(payload.sessionId),
          turn => nativeReceipts.get(
            peer.principal.kind === 'platform-user' ? peer.principal.uid : 0,
            payload.sessionId as string,
            turn,
          ),
        );
        const approvals = history.messages.flatMap(
          message => message.solutions
            ?? (message.solution === undefined
              ? []
              : [message.solution]),
        );
        if (payload.action === 'list') {
          return approvals;
        }
        if (typeof payload.solutionId !== 'string'
          || !approvals.some(solution => solution.id === payload.solutionId)) {
          throw new Error('Solution access denied');
        }
        const action = payload.action;
        if (!['detail', 'executions', 'approve', 'reject'].includes(String(action))) {
          throw new Error('Unsupported action');
        }
        const suffix = action === 'detail' ? '' : `/${String(action)}`;
        const upstream = await fetch(
          `${config.platformOrigin}${config.solutionsPath}/${encodeURIComponent(
            payload.solutionId,
          )}${suffix}`,
          {
            method: action === 'approve' || action === 'reject' ? 'POST' : 'GET',
            headers: {
              Authorization: `Bearer ${config.platformBearerToken}`,
              'X-SCMMS-User': subject,
              'Content-Type': 'application/json',
            },
            ...(action === 'approve' || action === 'reject' ? { body: '{}' } : {}),
            signal: AbortSignal.timeout(config.solutionPushTimeoutMs),
          },
        );
        const result = await upstream.json() as { status?: number; data?: unknown };
        if (!upstream.ok || result.status !== 0) {
          throw new Error('Platform operation rejected');
        }
        return result.data;
      },
    },
  );
  ctx.remoteAccess.registerPolicy(
    'platform-user',
    {
      bindings: function bindings(principal) {
        const admitted = browser?.admitted(principal.uid) === true
          || [...externalUsers.values()].some(
            user => user.uid === principal.uid
              && user.peer !== undefined
              && !user.peer.signal.aborted,
          );
        if (!admitted) {
          return [];
        }
        const browserBindings = browser?.bindings(principal.uid) ?? [];
        if (workspace === undefined) {
          return browserBindings;
        }
        return [
          ...browserBindings,
          {
            role: {
              name: 'gateway:diagnosis:create',
              resource: 'workspace',
              actions: ['session/create', 'workspace/follow'],
            },
            resource: { kind: 'workspace', id: workspace.id },
          },
          ...nativeOwners.sessions(principal.uid).map(
            id => ({
              role: {
                name: 'gateway:diagnosis:owned',
                resource: 'session' as const,
                actions: [
                  'session/create',
                  'session/prompt',
                  'session/cancel',
                  'session/page',
                  'session/follow',
                  'session/projections',
                ] as const,
              },
              resource: { kind: 'session' as const, id },
            }),
          ),
        ];
      },
    },
  );

  async function userHistory() {
    const user = current();
    const native = await Promise.all(
      nativeOwners.sessions(user.uid).map(
        id => readNativeHistory(
          ctx,
          user.peer,
          id,
          turn => nativeReceipts.get(user.uid, id, turn),
        ),
      ),
    );
    const legacy = await readLegacyHistory(
      join(
        dirname(resolve(config.historyPath)),
        'users',
        `${user.uid}.json`,
      ),
    );
    return [...native, ...legacy].sort(
      (left, right) => right.lastActiveAt - left.lastActiveAt,
    );
  }

  async function platformProxyHealth(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      json(res, 405, { status: -1, msg: 'method not allowed' })
      return
    }
    if (!ctx.connection.isOwnerAuthenticated(req)) {
      json(res, 401, { status: -1, msg: '请先登录 DSH 账户' })
      return
    }
    try {
      const payload = await requestBody(req)
      const origin = new URL(typeof payload.origin === 'string' ? payload.origin : '').origin
      const token = typeof payload.token === 'string' ? payload.token : ''
      const loginName = config.consoleAdminUsers[0]
      if (token.trim() === '' || loginName === undefined || !hasValidSubjectKey(config.userSubjectKey)) {
        json(res, 400, { status: -1, msg: '平台地址、Token 或用户主体配置不完整' })
        return
      }
      const subject = sealExternalSubject(loginName, config.userSubjectKey)
      const ok = await probePlatformSubject(
        { ...config, platformOrigin: origin, platformBearerToken: token, requestTimeoutMs: 8000 },
        subject,
      )
      json(res, ok ? 200 : 502, { status: ok ? 0 : -1, msg: ok ? '' : '平台鉴权失败，请检查地址和平台凭证' })
    } catch (error) {
      json(res, 502, { status: -1, msg: error instanceof Error ? error.message : '平台不可达或凭证无效' })
    }
  }

  async function health(_req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const upstream = await fetch(
        `${config.platformOrigin}${config.healthPath}`,
        { signal: AbortSignal.timeout(config.requestTimeoutMs) },
      );
      json(
        res,
        upstream.ok ? 200 : 502,
        {
          ok: upstream.ok,
          platform: config.platformOrigin,
          upstream: upstream.status,
          gateway: 'gateway',
        },
      );
    } catch (error) {
      json(
        res,
        502,
        {
          ok: false,
          platform: config.platformOrigin,
          error: error instanceof Error ? error.message : String(error),
        },
      );
    }
  }
  const nativeSolutions = new NativeSolutions((delegation, input) => pushSolution({
    platformOrigin: config.platformOrigin, solutionsPath: config.solutionsPath,
    serviceToken: config.platformBearerToken, externalUser: delegation.token,
    timeoutMs: config.solutionPushTimeoutMs, signal: delegation.signal,
  }, input), (uid, id, turn, result) => nativeReceipts.save(uid, id, turn, result));
  installNativeSessionExecution(
    ctx,
    {
      configured: function configured(agentCtx, agent, delegation) {
        installNativePersona(agentCtx, agent, allowedTools, allowsManagedTool);
        nativeSolutions.attach(agentCtx, agent, delegation);
      },
      owners: nativeOwners,

      async allowPreset(presetId) {
        const controller = ctx.get('aiopsAgentController');
        return controller !== undefined
          && (await controller.managedPresetIds()).includes(presetId);
      },
      get workspaceId() {
        if (workspace === undefined) {
          throw new Error('Platform workspace requires an authenticated platform interaction');
        }
        return workspace.id;
      },
      allowedTools,
      allowsManagedTool,
      authorize: async function authorize(peer, operation) {
        const requestingUser = requestUser.getStore();
        const subject = requestingUser?.peer === peer
          ? requestingUser.externalUser
          : browser?.subjectForPeer(peer);
        if (subject === undefined || peer.principal.kind !== 'platform-user') {
          throw new Error('Gateway user is not admitted');
        }
        peer.signal.throwIfAborted();
        const user = await authorizeExternalUser(subject);
        if (user.uid !== peer.principal.uid) {
          throw new Error('Gateway user identity changed');
        }
        const release = lifecycle.acquire(subject);
        try {
          return await operation({ uid: user.uid, token: subject, signal: peer.signal });
        } finally {
          release();
        }
      },
      mount: (agentCtx, delegation) => mcpController.mountForAgent(
        agentCtx,
        delegation.token,
        config.platformOrigin,
        delegation.signal,
      ),
    },
  );

  async function chat(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await requestBody(req);
    const message = typeof payload.message === 'string' ? payload.message.trim() : '';
    if (!message) {
      throw new Error('缺少 message');
    }
    if (current().external && externalUserFromBody(payload) === undefined) {
      throw new Error('缺少或非法 user');
    }
    const sessionId = typeof payload.sessionId === 'string' && payload.sessionId !== ''
      ? payload.sessionId
      : undefined;
    const native = sessionId === undefined
      || nativeOwners.owns(SessionId(sessionId), current().uid);
    if (native
      && payload.sandboxMode !== undefined
      && payload.sandboxMode !== config.sandboxMode) {
      json(res, 409, { status: -1, msg: '原生诊断暂不支持按请求切换沙箱档位' });
      return;
    }
    if (sessionId !== undefined && !native
      && !nativeOwners.owns(SessionId(sessionId), current().uid)) {
      json(res, 403, { status: -1, msg: '无权访问该会话' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    function send(frame: SseEvent): void {
      if (!res.writableEnded) {
        res.write(`event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`);
      }
    }
    send({ event: 'ping', data: { ts: Date.now() } });
    const heartbeat = setInterval(() => {
      send({ event: 'ping', data: { ts: Date.now() } });
    }, 5_000);
    heartbeat.unref();
    const ac = new AbortController();
    res.on('close', function handleClose() {
      clearInterval(heartbeat);
      ac.abort();
    });
    try {
      await runNativeChat(
        ctx,
        {
          peer: current().peer,
          workspaceId: (await ensurePlatformWorkspace()).id,
          owners: nativeOwners,
          message,
          ...(sessionId === undefined ? {} : { sessionId: SessionId(sessionId) }),
          signal: ac.signal,
          send,
          completion: (id, request) => nativeSolutions.result(id, request),
        },
      );
    } catch (error) {
      send(
        {
          event: 'error',
          data: { message: error instanceof Error ? error.message : String(error) },
        },
      );
    } finally {
      ctx.remoteAccess.invalidate();
    }
    if (!res.writableEnded) {
      res.end();
    }
  }


  async function cancel(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const payload = await requestBody(req);
    const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : '';
    if (sessionId === '') {
      throw new Error('缺少 sessionId');
    }
    if (nativeOwners.owns(SessionId(sessionId), current().uid)) {
      await ctx.typertGateway.invoke(
        {
          peer: current().peer,
          namespace: 'session',
          method: 'cancel',
          args: { request: { sessionId: SessionId(sessionId) } },
        },
      );
      json(res, 200, { status: 0, msg: 'success' });
      return;
    }
    if (!nativeOwners.owns(SessionId(sessionId), current().uid)) {
      json(res, 403, { status: -1, msg: '无权访问该会话' });
      return;
    }
    json(res, 409, { status: -1, msg: 'Historical diagnosis is read-only' });
  }

  async function sessions(_req: IncomingMessage, res: ServerResponse): Promise<void> {
    json(res, 200, { status: 0, msg: '', data: await userHistory() });
  }

  async function overview(_req: IncomingMessage, res: ServerResponse): Promise<void> {
    const history = await userHistory();
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const durations = history.flatMap(
      item => !item.active
        && item.durationMs !== null
        ? [item.durationMs]
        : [],
    );
    json(
      res,
      200,
      {
        status: 0,
        msg: '',
        data: {
          monthlySessions: history.filter(
            item => item.createdAt >= monthStart.getTime(),
          ).length,
          totalSessions: history.length,
          activeSessions: history.filter(item => item.active).length,
          averageDurationMs: durations.length === 0
            ? null
            : Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length),
          recent: history.slice(0, 10),
        },
      },
    );
  }

  async function session(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const sessionId = url.searchParams.get('sessionId') ?? url.searchParams.get('id') ?? '';
    if (sessionId === '') {
      throw new Error('缺少 sessionId');
    }
    if (nativeOwners.owns(SessionId(sessionId), current().uid)) {
      if (req.method === 'DELETE') {
        json(res, 405, { status: -1, msg: 'Method Not Allowed' });
        return;
      }
      json(
        res,
        200,
        {
          status: 0,
          msg: '',
          data: await readNativeHistory(
            ctx,
            current().peer,
            SessionId(sessionId),
            turn => nativeReceipts.get(current().uid, sessionId, turn),
          ),
        },
      );
      return;
    }
    const data = (await userHistory()).find(item => item.id === sessionId);
    if (req.method === 'DELETE') {
      json(res, 409, { status: -1, msg: 'Historical diagnosis is read-only' });
      return;
    }
    json(
      res,
      200,
      {
        status: data === undefined ? 1 : 0,
        msg: data === undefined ? '会话不存在' : '',
        data: data ?? null,
      },
    );
  }


  // 方案审批代理：面板在会话内直接批准/驳回/读执行结果，Gateway附带 Bearer 口令转发平台
  //（浏览器不持有平台对接口令，统一由Gateway代理，不下跳新窗口）
  async function solutionProxy(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (config.platformBearerToken === '') {
      json(res, 200, { status: 1, msg: '未配置平台对接口令（platformBearerToken）' });
      return;
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    // 允许的Gateway路径：/api/aiops/solutions/<id>/approve|reject（POST）与 /executions（GET）
    const m = /^\/api\/aiops\/solutions\/([A-Za-z0-9-]{8,64})\/(approve|reject|executions)$/.exec(
      url.pathname,
    );
    if (m === null) {
      json(res, 200, { status: 1, msg: '不支持的方案操作' });
      return;
    }
    const [, id, action] = m;
    const upstreamPath = `${config.solutionsPath}/${id}/${action}`;
    let upstream: Response;
    try {
      if (action === 'executions') {
        upstream = await fetch(
          `${config.platformOrigin}${upstreamPath}`,
          {
            headers: {
              Authorization: `Bearer ${config.platformBearerToken}`,
              'X-SCMMS-User': current().externalUser,
            },
            signal: AbortSignal.timeout(config.solutionPushTimeoutMs),
          },
        );
      } else {
        const payload = await requestBody(req);
        upstream = await fetch(`${config.platformOrigin}${upstreamPath}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.platformBearerToken}`,
            'X-SCMMS-User': current().externalUser,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(config.solutionPushTimeoutMs),
        });
      }
    } catch (error: unknown) {
      json(
        res,
        200,
        { status: 1, msg: `平台不可达：${error instanceof Error ? error.message : String(error)}` },
      );
      return;
    }
    const payload: unknown = await upstream.json().catch(() => undefined);
    json(res, 200, payload ?? { status: 1, msg: `平台返回 HTTP ${upstream.status}` });
  }
  // webServer 路由注册：静态路径 exact，方案代理按前缀挂载（含 :id/action 动态段）
  const routes: Array<{
    path: string
    kind?: 'exact' | 'prefix'
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
  }> = [
    { path: '/health', handler: health },
    {
      path: '/api/aiops/browser-session',
      handler: async function issueBrowserSession(req, res) {
        if (req.method !== 'POST' || browser === undefined) {
          json(res, 404, { status: -1 });
          return;
        }
        const payload = await requestBody(req);
        const url = await browser.issue(
          current().externalUser,
          typeof payload.tab === 'string' ? payload.tab : undefined,
        );
        json(res, 200, { status: 0, data: { url } });
      },
    },
    { path: '/api/aiops/chat', handler: chat },
    { path: '/api/aiops/cancel', handler: cancel },
    { path: '/api/aiops/sessions', handler: sessions },
    { path: '/api/aiops/overview', handler: overview },
    { path: '/api/aiops/session', handler: session },
    { path: '/api/aiops/solutions', kind: 'prefix', handler: solutionProxy },
  ];
  for (const route of routes) {
    ctx.effect(
      () => ctx.webServer.register(
        {
          kind: route.kind ?? 'exact',
          path: route.path,
          handler: function handleGatewayRequest(req, res) {
            cors(res);
            if (req.method === 'OPTIONS') {
              res.writeHead(204);
              res.end();
              return;
            }

            async function invoke(): Promise<void> {
              if (route.path === '/health') {
                await route.handler(req, res);
                return;
              }
              const authorization = authorizeGatewayRequest(
                typeof req.headers.authorization === 'string'
                  ? { authorization: req.headers.authorization }
                  : {},
                config.gatewayAuthTokens,
              );
              if (!authorization.ok) {
                res.setHeader('WWW-Authenticate', 'Bearer');
                json(res, 401, { status: -1, msg: 'unauthorized' });
                return;
              }
              let user: UserPool;
              try {
                const payload = req.method === 'POST' ? await requestBody(req) : undefined;
                let subject: string | undefined;
                if (route.path === '/api/aiops/chat') {
                  if (payload !== undefined) {
                    subject = externalUserFromBody(payload);
                  }
                } else {
                  subject = externalUserFromBody({ user: req.headers['x-scmms-user'] });
                }
                if (subject === undefined) {
                  json(res, 400, { status: -1, msg: '缺少或非法 user' });
                  return;
                }
                user = await authorizeExternalUser(subject);
              } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                json(res, 400, { status: -1, msg: `缺少或非法 user: ${detail}` });
                return;
              }
              if (user.peer === undefined) {
                json(res, 401, { status: -1, msg: 'Gateway user is not admitted' });
                return;
              }
              const release = lifecycle.acquire(user.externalUser);
              try {
                await requestUser.run(
                  { ...user, peer: user.peer },
                  () => route.handler(req, res),
                );
              } finally {
                release();
              }
            }
            void invoke().catch(
              (error: unknown) => {
                if (!res.writableEnded) {
                  json(
                    res,
                    200,
                    {
                      status: -1,
                      msg: `Gateway异常：${error instanceof Error
                        ? error.message
                        : String(error)}`,
                    },
                  );
                }
              },
            );
          },
        },
      ),
      `gateway: ${route.path}`,
    );
  }
  const browserWeb = ctx.connection.browserPeer.ctx.get('webServer');
  if (browserWeb !== undefined && browserWeb !== ctx.webServer) {
    ctx.effect(
      () => browserWeb.register({ kind: 'exact', path: '/api/platform-proxy/health', handler: platformProxyHealth }),
      'gateway: browser platform credential probe',
    );
  }
  ctx.effect(() => function disposeGateway() {
    lifecycle.dispose();
    for (const user of externalUsers.values()) {
      void user.peer?.dispose();
    }
    externalUsers.clear();
  }, 'gateway: dispose');
}
