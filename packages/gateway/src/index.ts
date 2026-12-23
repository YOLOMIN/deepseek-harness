import { bindNativeDelegation, installNativePersona, NativeSessionOwnership, installNativeSessionExecution } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import type {} from '@deepseek-ai/dsh-aiops-agent-controller';
import { BrowserIntegration } from './browser-auth/platform-browser-session.ts';
import { projectNativeEvents, projectNativeHistory, readNativeEvents, readNativeHistory } from './session-adapter/history-projection.ts';
import { projectApprovalEvents, type ApprovalProjection } from './approval-integration/event-projection.ts';
import { runNativeChat } from './session-adapter/chat-handler.ts';
import { projectNativeSessionDetail } from './session-adapter/session-detail-projection.ts';
import { PlatformWorkspaceLifecycle } from './platform-workspace.ts';
import { PlatformConnectionRegistry, type PlatformConnection } from './platform-registry.ts';
import { ToolCallId } from '@deepseek-ai/dsh-llm/brand';
import type {} from '@deepseek-ai/dsh-user-approval';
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
import { externalUserFromBody } from './gateway-auth.ts';
import { createLocalSolutionDelegation, ExternalUserIds, resolveExternalIdentity } from './external-identity.ts';
import { UserSessionLifecycle } from './user-session-lifecycle.ts';

/** Deployment choices for the platform integration routes. */
export interface Config {
  workspaceName: string
  /** Platform login names granted DSH console management. */
  consoleAdminUsers: string[]
  /** Explicit DSH-local username to platform login mapping for approved execution. */
  localPlatformUsers: Record<string, string>
  browserTarget: string
  /** Base origin of the integrated platform. Required per deployment. */
  platformOrigin: string
  /** Upstream health endpoint used by the browser platform health probe. */
  healthPath: string
  /** Workspace used by native diagnosis sessions. */
  sessionCwd: string
  /** Persistent transcript path used for Copilot history replay. */
  historyPath: string
  /** Copilot 会话的沙箱模式：read-only 时写操作需人工确认后沙箱升级执行。 */
  sandboxMode: 'read-only' | 'workspace-write' | 'danger-full-access'
  /** Bearer token for the platform MCP API. */
  platformBearerToken: string
  /** Dedicated account used for MCP management discovery. */
  managementUser: string
  /** Upstream request deadline in milliseconds. */
  requestTimeoutMs: number
  /** Static Bearer tokens accepted from every integrated platform caller. */
  gatewayAuthTokens: string[]
  /** Maximum post-turn wait for a durable provider or user title. */
  titleFallbackTimeoutMs: number
  /** Idle lifetime for an authenticated external user pool. */
  gatewayUserIdleTimeoutMs: number
  /** Exact tool names permitted in native platform diagnosis. */
  nativeAllowedTools: string[]
}
/** Validated deployment choices. */
export const Config = z.object(
  {
    workspaceName: z.string().min(1).default('平台运维'),
    consoleAdminUsers: z.array(z.string().min(1)).default([]),
    localPlatformUsers: z.dict(String).default({}),
    browserTarget: z.string().default(''),
    platformOrigin: z.string().pattern(/^https?:\/\/[^\s]+$/u),
    healthPath: z.string().min(1).default('/api/aiops/health'),
    sessionCwd: z.string().min(1).default(process.cwd()),
    historyPath: z.string().min(1).default('.aiops-copilot-history.json'),
    sandboxMode: z.union(['read-only', 'workspace-write', 'danger-full-access'])
      .default(
        'workspace-write',
      ),
    platformBearerToken: z.string().default(''),
    managementUser: z.string().min(1).default('agentadm'),
    requestTimeoutMs: z.number().min(1).max(120_000).default(3_000),
    titleFallbackTimeoutMs: z.number().min(0).max(60_000).default(15_000),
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
  'approval',
  'aiopsMcpController',
];

function cors(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, user');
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
  mcpController.setManagementUser(config.managementUser);
  mcpController.setManagementEndpoint(config.platformOrigin, config.platformBearerToken);

  function allowsManagedTool(name: string): boolean {
    return ctx.aiopsMcpController.allowsTool(name);
  }

  const platformRegistry = new PlatformConnectionRegistry({
    id: 'scmms',
    name: config.workspaceName,
    origin: config.platformOrigin,
    mcpToken: config.platformBearerToken,
    inboundTokens: config.gatewayAuthTokens,
    workspaceName: config.workspaceName,
    accounts: [],
    agentPresets: [],
    managementUser: config.managementUser,
  });

  interface UserPool {
    uid: number
    username: string
    token: string
    externalUser: string
    connection: PlatformConnection
    key: string
    peer?: PeerScope
  }
  const externalUsers = new Map<string, UserPool>();
  mcpController.setInteractiveIdentityResolver((principal) => {
    if (principal.kind === 'platform-user') {
      const user = [...externalUsers.values()].find(
        candidate => candidate.uid === principal.uid && candidate.peer?.signal.aborted !== true,
      );
      if (user === undefined) {return undefined;}
      return {
        subject: user.externalUser,
        origin: user.connection.origin,
        token: user.connection.mcpToken,
      };
    }
    if (principal.kind === 'owner' && principal.username !== undefined) {
      const subject = config.localPlatformUsers[principal.username];
      if (subject === undefined) {return undefined;}
      const connection = platformRegistry.default;
      return { subject, origin: connection.origin, token: connection.mcpToken };
    }
    return undefined;
  });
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
  const activePlatform = new AsyncLocalStorage<PlatformConnection>();
  const localSolutionUser = new AsyncLocalStorage<string>();
  ctx.on('api-session/creating', ({ invocation }, next) => {
    const principal = invocation.peer.principal;
    return principal.kind === 'owner' && principal.username !== undefined
      ? localSolutionUser.run(principal.username, next)
      : next();
  });
  ctx.on('api-session/prompting', ({ invocation }, next) => {
    const principal = invocation.peer.principal;
    return principal.kind === 'owner' && principal.username !== undefined
      ? localSolutionUser.run(principal.username, next)
      : next();
  });

  function current(): UserPool & { readonly peer: PeerScope; readonly external: boolean } {
    const value = requestUser.getStore();
    if (value === undefined) {
      throw new Error('需要用户委托授权');
    }
    return { ...value, peer: value.peer, external: true };
  }

  async function identity(
    connection: PlatformConnection,
    subject: string,
  ): Promise<{ uid: number; username: string; role: number; manageConsole: boolean }> {
    const verified = await resolveExternalIdentity(connection, subject, externalUserIds);
    return {
      ...verified,
      manageConsole: config.consoleAdminUsers.includes(subject)
        || config.consoleAdminUsers.includes(`${connection.id}:${subject}`),
    };
  }

  async function authorizeExternalUser(
    connection: PlatformConnection,
    subject: string,
  ): Promise<UserPool> {
    const key = `${connection.id}:${subject}`;
    let verified: Awaited<ReturnType<typeof identity>>;
    try {
      verified = await identity(connection, subject);
    } catch (error) {
      const previous = externalUsers.get(key);
      externalUsers.delete(key);
      ctx.remoteAccess.invalidate();
      await previous?.peer?.dispose();
      throw error;
    }
    await ensurePlatformWorkspace(connection);
    const existing = externalUsers.get(key);
    if (existing !== undefined) {
      existing.connection = connection;
      return existing;
    }
    const uid = verified.uid;
    const peer = ctx.connection.createPeer(
      { principal: { kind: 'platform-user', uid }, interactions: 'none' },
    );
    const user: UserPool = {
      uid,
      username: verified.username,
      token: subject,
      externalUser: subject,
      peer,
      connection,
      key,
    };
    externalUsers.set(key, user);
    ctx.remoteAccess.invalidate();
    return user;
  }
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
  const workspaces = new Map<string, Workspace>();
  const platformWorkspaces = new Map<string, PlatformWorkspaceLifecycle>();

  async function preparePlatformWorkspace(connection: PlatformConnection): Promise<Workspace> {
    const registered = await ctx.workspaceRegistry.create(
      resolve(config.sessionCwd),
      connection.workspaceName,
    );
    if (registered.title !== connection.workspaceName) {
      await registered.setTitle(connection.workspaceName);
    }
    workspaces.set(connection.id, registered);
    return registered;
  }

  async function ensurePlatformWorkspace(connection: PlatformConnection): Promise<Workspace> {
    let lifecycle = platformWorkspaces.get(connection.id);
    if (lifecycle === undefined) {
      lifecycle = new PlatformWorkspaceLifecycle(() => preparePlatformWorkspace(connection));
      platformWorkspaces.set(connection.id, lifecycle);
    }
    return lifecycle.ensure();
  }

  function workspaceForUid(uid: number): Workspace | undefined {
    const user = [...externalUsers.values()].find(candidate => candidate.uid === uid);
    return user === undefined ? undefined : workspaces.get(user.connection.id);
  }

  function connectionForUid(uid: number): PlatformConnection {
    return [...externalUsers.values()].find(candidate => candidate.uid === uid)?.connection
      ?? platformRegistry.default;
  }

  async function syncPlatformIntegration(): Promise<void> {
    const descriptor = ctx.get('settings')?.describe().find(row => row.ns === 'ui-settings-account');
    const value = descriptor?.value;
    if (typeof value !== 'object' || value === null) {return;}
    const encoded: unknown = Reflect.get(value, 'operationsPlatformsJson');
    const defaultId: unknown = Reflect.get(value, 'defaultPlatformId');
    if (typeof encoded !== 'string') {return;}
    const parsed: unknown = JSON.parse(encoded);
    platformRegistry.configure(parsed, typeof defaultId === 'string' ? defaultId : undefined);
    config.platformOrigin = platformRegistry.default.origin;
    config.platformBearerToken = platformRegistry.default.mcpToken;
    config.managementUser = platformRegistry.default.managementUser;
    ctx.aiopsMcpController.setManagementUser(config.managementUser);
    ctx.aiopsMcpController.setManagementEndpoint(config.platformOrigin, config.platformBearerToken);
    ctx.remoteAccess.invalidate();
  }

  ctx.on('settings/document-updated', (namespace) => {
    if (namespace !== 'ui-settings-account') {return;}
    void syncPlatformIntegration().catch((error: unknown) => {
      ctx.logger.error(`Platform integration synchronization failed: ${String(error)}`);
    });
  });
  await syncPlatformIntegration().catch((error: unknown) => {
    ctx.logger.error(`Initial platform integration synchronization failed: ${String(error)}`);
  });
  await mcpController.restoreConnections();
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
      identity: subject => identity(platformRegistry.default, subject),
      authorize: async function authorize(subject) {
        const user = await authorizeExternalUser(platformRegistry.default, subject);
        return { uid: user.uid, subject };
      },
      owned: uid => nativeOwners.sessions(uid),
      diagnosis: async function diagnosis(peer, subject, payload) {
        if (peer.principal.kind !== 'platform-user' || typeof payload.sessionId !== 'string'
          || !nativeOwners.owns(SessionId(payload.sessionId), peer.principal.uid)) {
          throw new Error('Diagnosis access denied');
        }
        await authorizeExternalUser(connectionForUid(peer.principal.uid), subject);
        const { events } = await readNativeEvents(ctx, peer, SessionId(payload.sessionId));
        const rows = projectApprovalEvents(payload.sessionId, events);
        if (payload.action === 'list') {return rows;}
        if (typeof payload.solutionId !== 'string') {throw new Error('Approval access denied');}
        const row = rows.find(item => item.id === payload.solutionId);
        if (row === undefined) {throw new Error('Approval access denied');}
        const action = payload.action;
        if (action === 'detail') {return row;}
        if (action === 'executions') {return row.result === undefined ? [] : [row.result];}
        if (action === 'approve' || action === 'reject') {
          const outcome = action === 'approve' ? 'allowed-once' : 'rejected';
          if (!settleApproval(row, outcome)) {throw new Error('Approval already settled');}
          return { id: row.id, status: action === 'approve' ? 'approved' : 'rejected' };
        }
        throw new Error('Unsupported action');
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
        const workspace = workspaceForUid(principal.uid);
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
    const native = (await Promise.all(
      nativeOwners.sessions(user.uid).map(async (id) => {
        try {
          return [await readNativeHistory(ctx, user.peer, id)];
        } catch (error) {
          if (error instanceof RemoteError && error.code === 'session/not-found') {
            ctx.logger.warn(`Skipping missing native session: ${id}`);
            return [];
          }
          throw error;
        }
      }),
    )).flat();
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
      json(res, 405, { status: -1, msg: 'method not allowed' });
      return;
    }
    const authenticated = ctx.connection.isOwnerAuthenticated(req);
    if (!authenticated) {
      json(res, 401, { status: -1, msg: '请先登录 DSH 账户' });
      return;
    }
    try {
      const payload = await requestBody(req);
      const origin = new URL(typeof payload.origin === 'string' ? payload.origin : '').origin;
      const response = await fetch(`${origin}${config.healthPath}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      json(res, response.ok ? 200 : 502, {
        status: response.ok ? 0 : -1,
        msg: response.ok ? '' : `平台健康检查失败：HTTP ${response.status}`,
      });
    } catch (error) {
      json(res, 502, { status: -1, msg: error instanceof Error ? error.message : '平台不可达或凭证无效' });
    }
  }

  function health(_req: IncomingMessage, res: ServerResponse): void {
    json(res, 200, { ok: true, gateway: 'gateway' });
  }

  async function localUsernameForOwner(owner: number | undefined): Promise<string | undefined> {
    if (owner === undefined) {return undefined;}
    for (const [username, platformLogin] of Object.entries(config.localPlatformUsers)) {
      if (await externalUserIds.assign(platformLogin) === owner) {return username;}
      if (await externalUserIds.assign(`dsh-local:${username}`) === owner) {return username;}
    }
    return undefined;
  }

  installNativeSessionExecution(
    ctx,
    {
      configured: function configured(agentCtx, agent) {
        installNativePersona(agentCtx, agent, allowedTools, allowsManagedTool);
      },
      owners: nativeOwners,
      allowLocal: async owner => await localUsernameForOwner(owner) !== undefined,

      async allowPreset(presetId) {
        const connection = activePlatform.getStore()
          ?? requestUser.getStore()?.connection ?? platformRegistry.default;
        if (connection.agentPresets.length > 0 && !connection.agentPresets.includes(presetId)) {
          return false;
        }
        const controller = ctx.get('aiopsAgentController');
        return controller !== undefined
          && (await controller.managedPresetIds()).includes(presetId);
      },
      get workspaceId() {
        const connection = activePlatform.getStore()
          ?? requestUser.getStore()?.connection ?? platformRegistry.default;
        const workspace = workspaces.get(connection.id);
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
        const connection = requestingUser?.connection ?? connectionForUid(peer.principal.uid);
        const user = await authorizeExternalUser(connection, subject);
        if (user.uid !== peer.principal.uid) {
          throw new Error('Gateway user identity changed');
        }
        const release = lifecycle.acquire(user.key);
        try {
          return await activePlatform.run(connection, () => operation({
            uid: user.uid, username: user.username, token: subject, signal: peer.signal,
          }));
        } finally {
          release();
        }
      },
      mount: (agentCtx, delegation) => {
        const connection = activePlatform.getStore()
          ?? requestUser.getStore()?.connection ?? platformRegistry.default;
        return mcpController.mountForAgent(
          agentCtx,
          delegation.token,
          connection.origin,
          delegation.signal,
          connection.mcpToken,
        );
      },
    },
  );
  ctx.on('api-session/configuring', async (agentCtx, agent) => {
    const controller = ctx.get('aiopsAgentController');
    if (controller === undefined) {return;}
    const presetId = agent.session.header.agentPreset;
    if (presetId === undefined || !(await controller.managedPresetIds()).includes(presetId)) {
      return;
    }
    const owner = nativeOwners.owner(agent.id);
    let username = localSolutionUser.getStore();
    if (owner !== undefined) {
      const restoredUsername = await localUsernameForOwner(owner);
      if (restoredUsername === undefined) {return;}
      if (username !== undefined && username !== restoredUsername) {
        throw new Error('Native diagnosis is not owned by this local user');
      }
      username = restoredUsername;
    }
    if (username === undefined) {throw new Error('本地运维方案需要已认证的本地账户');}
    const lifetime = new AbortController();
    agentCtx.effect(() => () => lifetime.abort(), 'gateway: local solution lifetime');
    const delegation = await createLocalSolutionDelegation(
      username,
      config,
      externalUserIds,
      lifetime.signal,
    );
    await bindNativeDelegation(
      agentCtx,
      agent,
      delegation,
      allowedTools,
      (sessionCtx, currentDelegation) => mcpController.mountForAgent(
        sessionCtx,
        currentDelegation.token,
        platformRegistry.default.origin,
        currentDelegation.signal,
        platformRegistry.default.mcpToken,
      ),
      allowsManagedTool,
    );
    await nativeOwners.claim(agent.id, delegation.uid);
    installNativePersona(agentCtx, agent, allowedTools, allowsManagedTool);
  });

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
          workspaceId: (await ensurePlatformWorkspace(current().connection)).id,
          owners: nativeOwners,
          message,
          ...(sessionId === undefined ? {} : { sessionId: SessionId(sessionId) }),
          signal: ac.signal,
          titleFallbackTimeoutMs: config.titleFallbackTimeoutMs,
          send,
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
      const native = await readNativeEvents(ctx, current().peer, SessionId(sessionId));
      const history = projectNativeHistory(sessionId, native.createdAt, native.events, Date.now());
      const includeEvents = url.searchParams.get('includeEvents') === '1';
      const detail = projectNativeSessionDetail({
        header: native.header,
        events: native.events,
        resumable: !history.active,
        user: current().externalUser,
      });
      json(
        res,
        200,
        {
          ...detail,
          ...(includeEvents ? { events: projectNativeEvents(native.events) } : {}),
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

  async function approvalRowsFor(
    user: UserPool & { readonly peer: PeerScope },
  ): Promise<ApprovalProjection[]> {
    const rows = await Promise.all(nativeOwners.sessions(user.uid).map(async (sessionId) => {
      try {
        const { events } = await readNativeEvents(ctx, user.peer, sessionId);
        return projectApprovalEvents(sessionId, events);
      } catch (error) {
        if (error instanceof RemoteError && error.code === 'session/not-found') {return [];}
        throw error;
      }
    }));
    return rows.flat().sort((left, right) => right.updatedAt - left.updatedAt);
  }

  async function approvalRows(): Promise<ApprovalProjection[]> {
    return approvalRowsFor(current());
  }

  async function permissionUser(
    payload: Record<string, unknown>,
    connection: PlatformConnection,
  ): Promise<UserPool | undefined> {
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
    if (requestId === '') {
      return undefined;
    }
    const candidates = new Map<number, UserPool & { readonly peer: PeerScope }>();
    for (const candidate of externalUsers.values()) {
      if (candidate.connection.id !== connection.id
        || candidate.peer === undefined || candidate.peer.signal.aborted) {
        continue;
      }
      const admitted = { ...candidate, peer: candidate.peer };
      const rows = await approvalRowsFor(admitted);
      if (rows.some(row => row.id === requestId && row.status === 'pending')) {
        candidates.set(candidate.uid, admitted);
      }
    }
    const owners = [...candidates.values()];
    const owner = owners[0];
    if (owners.length !== 1 || owner === undefined) {
      return undefined;
    }
    return authorizeExternalUser(connection, owner.externalUser);
  }

  function settleApproval(
    row: ApprovalProjection,
    outcome: 'allowed-once' | 'rejected',
  ): boolean {
    if (row.decision?.outcome === outcome) {
      return true;
    }
    if (row.status !== 'pending') {
      return false;
    }
    return ctx.approval.respond(ToolCallId(row.id), outcome);
  }

  async function approvalList(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'GET') {
      json(res, 405, { status: -1, msg: 'Method Not Allowed' });
      return;
    }
    json(res, 200, { status: 0, msg: '', data: await approvalRows() });
  }

  async function approvalProxy(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/api/aiops/approvals') {
      await approvalList(req, res);
      return;
    }
    const match = /^\/api\/aiops\/approvals\/([^/]+)(?:\/(approve|reject|executions))?$/
      .exec(url.pathname);
    if (match === null) {
      json(res, 404, { status: -1, msg: '不支持的审批操作' });
      return;
    }
    const id = decodeURIComponent(match[1] ?? '');
    const action = match[2];
    const row = (await approvalRows()).find(item => item.id === id);
    if (row === undefined) {
      json(res, 404, { status: -1, msg: '审批不存在或无权访问' });
      return;
    }
    if (action === undefined) {
      if (req.method !== 'GET') {
        json(res, 405, { status: -1, msg: 'Method Not Allowed' });
        return;
      }
      json(res, 200, { status: 0, msg: '', data: row });
      return;
    }
    if (action === 'executions') {
      if (req.method !== 'GET') {
        json(res, 405, { status: -1, msg: 'Method Not Allowed' });
        return;
      }
      json(res, 200, { status: 0, msg: '', data: row.result === undefined ? [] : [row.result] });
      return;
    }
    if (req.method !== 'POST') {
      json(res, 405, { status: -1, msg: 'Method Not Allowed' });
      return;
    }
    const outcome = action === 'approve' ? 'allowed-once' : 'rejected';
    if (!settleApproval(row, outcome)) {
      json(res, 409, { status: -1, msg: '审批已完成或已失效' });
      return;
    }
    json(res, 200, {
      status: 0,
      msg: 'success',
      data: { id: row.id, status: action === 'approve' ? 'approved' : 'rejected' },
    });
  }
  async function permission(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') {
      json(res, 405, { status: -1, msg: 'Method Not Allowed' });
      return;
    }
    const payload = await requestBody(req);
    const requestId = typeof payload.requestId === 'string' ? payload.requestId : '';
    if (requestId === '' || typeof payload.allow !== 'boolean') {
      json(res, 400, { status: -1, msg: '缺少或非法 requestId、allow' });
      return;
    }
    const row = (await approvalRows()).find(item => item.id === requestId);
    if (row === undefined) {
      json(res, 404, { status: -1, msg: '审批不存在或无权访问' });
      return;
    }
    const outcome = payload.allow ? 'allowed-once' : 'rejected';
    if (!settleApproval(row, outcome)) {
      json(res, 409, { status: -1, msg: '审批已完成或已失效' });
      return;
    }
    json(res, 200, {
      status: 0,
      msg: 'success',
      data: { id: row.id, status: payload.allow ? 'approved' : 'rejected' },
    });
  }

  // webServer 路由注册：静态路径 exact，审批操作由 DSH 原生回答器处理。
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
    { path: '/api/aiops/permission', handler: permission },
    { path: '/api/aiops/cancel', handler: cancel },
    { path: '/api/aiops/sessions', handler: sessions },
    { path: '/api/aiops/overview', handler: overview },
    { path: '/api/aiops/session', handler: session },
    { path: '/api/aiops/approvals', kind: 'prefix', handler: approvalProxy },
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
              const connection = platformRegistry.forAuthorization(req.headers.authorization);
              if (connection === undefined) {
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
                  subject = externalUserFromBody({ user: payload?.user ?? req.headers.user });
                }
                if (route.path === '/api/aiops/session' && req.method === 'GET' && subject === undefined) {
                  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
                  const sessionId = url.searchParams.get('sessionId') ?? url.searchParams.get('id') ?? '';
                  subject = sessionId === '' ? undefined
                    : externalUserIds.loginFor(
                      connection.id,
                      nativeOwners.owner(SessionId(sessionId)),
                    );
                }
                if (route.path === '/api/aiops/cancel' && subject === undefined) {
                  const sessionId = typeof payload?.sessionId === 'string' ? payload.sessionId : '';
                  subject = sessionId === '' ? undefined
                    : externalUserIds.loginFor(
                      connection.id,
                      nativeOwners.owner(SessionId(sessionId)),
                    );
                }
                if (route.path === '/api/aiops/permission' && subject === undefined) {
                  const legacyUser = await permissionUser(payload ?? {}, connection);
                  if (legacyUser === undefined) {
                    json(res, 400, { status: -1, msg: '缺少或非法 user' });
                    return;
                  }
                  user = legacyUser;
                } else {
                  if (subject === undefined) {
                    json(res, 400, { status: -1, msg: '缺少或非法 user' });
                    return;
                  }
                  user = await authorizeExternalUser(connection, subject);
                }
              } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                ctx.logger.warn(`Gateway admission failed: ${req.method ?? ''} ${route.path}: ${detail}`);
                json(res, 400, { status: -1, msg: `缺少或非法 user: ${detail}` });
                return;
              }
              if (user.peer === undefined) {
                json(res, 401, { status: -1, msg: 'Gateway user is not admitted' });
                return;
              }
              const release = lifecycle.acquire(user.key);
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
