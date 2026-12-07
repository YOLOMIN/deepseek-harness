import { CONSOLE_MANAGEMENT_ACTIONS } from '@deepseek-ai/dsh-client-ui-aiops/access';
import { randomBytes, createHash } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { RemoteAccessBinding } from '@deepseek-ai/dsh-api-remote-access';
import { REMOTE_ACCESS_SNAPSHOT_KEY } from '@deepseek-ai/dsh-api-remote-access';
import type {} from '@deepseek-ai/dsh-client-connection';
import type {} from '@deepseek-ai/dsh-host-webserver';

interface Identity {
  uid: number
  username: string
  role: number
  manageConsole: boolean
}

interface Options {
  target: string
  platformUrl: string
  publicPlatforms?: () => Array<{ name: string; loginUrl: string }>
  lifetimeMs: number
  identity(subject: string): Promise<Identity>
  authorize(subject: string): Promise<{ uid: number; subject: string }>
  owned(uid: number): SessionId[]
  diagnosis(
    peer: PeerScope,
    subject: string,
    payload: Record<string, unknown>
  ): Promise<unknown>
}

interface Entry { subject: string; identity: Identity; peer: PeerScope; expires: number }
const COOKIE = 'dsh_platform_session';
const digest = (value: string): string => createHash('sha256').update(value).digest('hex');


/** Server-authenticated subjects exchanged for scoped HttpOnly browser sessions. */
export class BrowserIntegration {
  private readonly tickets = new Map<string, { subject: string; expires: number; tab?: string }>();
  private readonly sessions = new Map<string, Entry>();
  constructor(
    private readonly ctx: Context,
    private readonly options: Options,
  ) {
    const target = new URL(options.target);
    ctx.connection.registerBrowserAdmission(
      (request) => {
        const headers = request.headers;
        const cookie = headers instanceof Headers ? headers.get('cookie') : headers.cookie;
        const authorization = headers instanceof Headers
          ? headers.get('authorization')
          : headers.authorization;
        const mode = headers instanceof Headers
          ? headers.get('sec-fetch-mode')
          : headers['sec-fetch-mode'];
        const entry = this.find(typeof cookie === 'string' ? cookie : undefined);
        if (entry !== undefined) {
          return { peer: entry.peer };
        }
        if (ctx.connection.isOwnerAuthenticated(request)) return undefined;
        if (typeof authorization === 'string' && !mode) {
          return undefined;
        }
        return { rejection: 401, publicShell: true };
      },
    );
    ctx.on(
      'connection/request',
      async (req, _res, next) => {
        const entry = this.find(req.headers.cookie);
        if (entry !== undefined) {
          try {
            const identity = await options.identity(entry.subject).catch((error: unknown) => {
              this.remove(entry);
              throw error;
            });
            if (identity.uid !== entry.identity.uid
              || identity.manageConsole !== entry.identity.manageConsole) {
              throw new Error('Identity changed');
            }
            await options.authorize(entry.subject);
          } catch {
            this.remove(entry);
            _res.writeHead(401).end();
            return;
          }
        }
        return next();
      },
    );
    {
      const web = ctx.connection.browserPeer.ctx.get('webServer');
      if (web === undefined) {
        throw new Error('Browser WebServer unavailable');
      }
      ctx.effect(
        () => ctx.root.on(
          'webserver/index-request-inject',
          (table, request) => {
            const entry = this.find(request.headers.cookie);
            if (entry === undefined) {
              const localAuthed = this.ctx.connection.isOwnerAuthenticated(request)
              table.push(
                { kind: 'global', name: '__DSH_PUBLIC_SHELL__', value: !localAuthed },
                { kind: 'global', name: '__DSH_PLATFORM_LINKS__', value: options.publicPlatforms?.() ?? [] },
                { kind: 'global', name: REMOTE_ACCESS_SNAPSHOT_KEY,
                  value: localAuthed
                    ? { type: 'baseline', owner: true }
                    : { type: 'baseline', owner: false, grants: [] } },
              );
              return;
            }
            table.push(
              { kind: 'global', name: '__DSH_PLATFORM_AUTH_ORIGIN__', value: target.origin },
            );
            table.push(
              {
                kind: 'global',
                name: REMOTE_ACCESS_SNAPSHOT_KEY,
                value: ctx.remoteAccess.snapshotFor(entry.peer.principal),
              },
            );
          },
        ),
        'browser integration: boot permissions',
      );
      for (const action of ['identity', 'logout', 'diagnosis']) {
        ctx.effect(
          () => web.register(
            {
              kind: 'exact',
              path: `/platform-auth/${action}`,
              handler: async (req, res) => {
                res.setHeader('Cache-Control', 'no-store');
                if (req.method !== 'POST') {
                  res.writeHead(405).end();
                  return;
                }
                if ((req.headers.origin !== undefined && req.headers.origin !== target.origin)
                  || req.headers['sec-fetch-site'] === 'cross-site') {
                  res.writeHead(403).end();
                  return;
                }
                const entry = this.find(req.headers.cookie);
                if (entry === undefined) {
                  res.writeHead(401).end();
                  return;
                }
                try {
                  const identity = await options.identity(entry.subject)
                    .catch(
                      (error: unknown) => {
                        this.remove(entry);
                        throw error;
                      },
                    );
                  await options.authorize(entry.subject);
                  if (identity.uid !== entry.identity.uid
                    || identity.manageConsole !== entry.identity.manageConsole) {
                    this.remove(entry);
                    throw new Error('Identity changed');
                  }
                  let value: unknown = {
                    name: identity.username,
                    role: identity.role,
                    providerId: 'platform',
                  };
                  if (action === 'logout') {
                    this.remove(entry);
                    value = null;
                    res.setHeader(
                      'Set-Cookie',
                      `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
                    );
                  } else if (action === 'diagnosis') {
                    let bytes = 0;
                    const chunks: Buffer[] = [];
                    for await (const chunk of req as AsyncIterable<Buffer>) {
                      const part = Buffer.from(chunk);
                      bytes += part.length;
                      if (bytes > 65536) {
                        throw new Error('Request too large');
                      }
                      chunks.push(part);
                    }
                    const payload: unknown = JSON.parse(Buffer.concat(chunks) .toString('utf8'));
                    if (typeof payload !== 'object'
                      || payload === null
                      || Array.isArray(payload)) {
                      throw new Error('Invalid request');
                    }
                    value = await options.diagnosis(
                      entry.peer,
                      entry.subject,
                      payload as Record<string, unknown>,
                    );
                  }
                  res.writeHead(200, { 'Content-Type': 'application/json' }).end(
                    JSON.stringify({ result: { ok: true, value } }),
                  );
                } catch {
                  res.writeHead(401, { 'Content-Type': 'application/json' }).end(
                    JSON.stringify(
                      {
                        result: {
                          ok: false,
                          error: { message: 'Platform identity or operation rejected' },
                        },
                      },
                    ),
                  );
                }
              },
            },
          ),
          `browser integration: ${action}`,
        );
      }
      ctx.effect(
        () => web.register(
          {
            kind: 'exact',
            path: '/platform-entry',
            handler: async (req, res) => {
              const url = new URL(req.url ?? '/', target);
              const key = digest(url.searchParams.get('ticket') ?? '');
              const ticket = this.tickets.get(key);
              this.tickets.delete(key);
              if (req.method !== 'GET'
                || ticket === undefined
                || ticket.expires <= Date.now()) {
                res.writeHead(401).end();
                return;
              }
              try {
                const identity = await options.identity(ticket.subject);
                await options.authorize(ticket.subject);
                const value = randomBytes(32).toString('base64url');
                const peer = ctx.connection.createPeer(
                  {
                    principal: { kind: 'platform-user', uid: identity.uid },
                    interactions: 'answer',
                  },
                );
                const previous = this.find(req.headers.cookie);
                if (previous !== undefined) {
                  this.remove(previous);
                }
                this.sessions.set(
                  digest(value),
                  {
                    subject: ticket.subject,
                    identity,
                    peer,
                    expires: Date.now() + options.lifetimeMs,
                  },
                );
                ctx.remoteAccess.invalidate(peer.principal);
                const secure = target.protocol === 'https:' ? '; Secure' : '';
                const cookies = [
                  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
                    options.lifetimeMs / 1000,
                  )}${secure}`,
                ];
                if (ticket.tab !== undefined) {
                  cookies.push(
                    `pf_tab=${ticket.tab}; Path=/; SameSite=Lax; Max-Age=60${secure}`,
                  );
                }
                res.writeHead(
                  302,
                  {
                    Location: target.href,
                    'Set-Cookie': cookies,
                    'Cache-Control': 'no-store',
                    'Referrer-Policy': 'no-referrer',
                  },
                ).end();
              } catch {
                res.writeHead(401).end();
              }
            },
          },
        ),
        'browser integration: entry',
      );
    }
    ctx.effect(() => {
      const timer = setInterval(() => {
        for (const [key, ticket] of this.tickets) {
          if (ticket.expires <= Date.now()) {
            this.tickets.delete(key);
          }
        }
        for (const entry of this.sessions.values()) {
          if (entry.expires <= Date.now()) {
            this.remove(entry);
          }
        }
      }, 30000);
      timer.unref();
      return async () => {
        clearInterval(timer);
        const entries = [...this.sessions.values()];
        this.sessions.clear();
        this.tickets.clear();
        await Promise.all(entries.map(entry => entry.peer.dispose()));
      };
    }, 'browser integration: lifetime');
  }

  private find(raw?: string): Entry | undefined {
    const values = (raw ?? '').split(';').map(value => value.trim()).filter(
      value => value.startsWith(`${COOKIE}=`),
    );
    if (values.length !== 1 || values[0] === undefined) {
      return undefined;
    }
    const entry = this.sessions.get(digest(values[0].slice(COOKIE.length + 1)));
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expires <= Date.now() || entry.peer.signal.aborted) {
      this.remove(entry);
      return undefined;
    }
    return entry;
  }

  private remove(entry: Entry): void {
    for (const [key, candidate] of this.sessions) {
      if (candidate === entry) {
        this.sessions.delete(key);
      }
    }
    this.ctx.remoteAccess.invalidate(entry.peer.principal);
    void entry.peer.dispose().catch((error: unknown) => {
      this.ctx.logger.warn(String(error));
    });
  }

  async issue(subject: string, tab?: string): Promise<string> {
    await this.options.identity(subject);
    const ticket = randomBytes(32).toString('base64url');
    this.tickets.set(
      digest(ticket),
      {
        subject,
        expires: Date.now() + 60000,
        ...(tab !== undefined && /^[a-z]+$/.test(tab) ? { tab } : {}),
      },
    );
    const url = new URL('/platform-entry', this.options.target);
    url.searchParams.set('ticket', ticket);
    return url.href;
  }

  /** Resolve only the credential admitted for this exact live browser connection.
   * @param peer - server-owned connection requesting delegated execution.
   * @returns The admitted subject, or undefined for an expired or unrelated connection.
   */
  subjectForPeer(peer: PeerScope): string | undefined {
    const entry = [...this.sessions.values()].find(candidate => candidate.peer === peer);
    if (entry === undefined) {
      return undefined;
    }
    if (entry.expires <= Date.now() || peer.signal.aborted) {
      this.remove(entry);
      return undefined;
    }
    return entry.subject;
  }

  admitted(uid: number): boolean {
    return [...this.sessions.values()].some(
      entry => entry.identity.uid === uid
        && entry.expires > Date.now()
        && !entry.peer.signal.aborted,
    );
  }

  bindings(uid: number): RemoteAccessBinding[] {
    const entries = [...this.sessions.values()].filter(
      entry => entry.identity.uid === uid
        && entry.expires > Date.now()
        && !entry.peer.signal.aborted,
    );
    if (entries.length === 0) {
      return [];
    }
    return [
      {
        role: {
          name: 'platform:history',
          resource: 'global',
          actions: [
            'session/list',
            'session/search',
            'session/control',
            'workspace/follow',
            'session/modelCatalog',
            'llm/listProviders',
            'llm/listConfigurableProviders',
          ],
        },
        resource: { kind: 'global' },
      },
      ...entries.some(entry => entry.identity.manageConsole)
        ? [
          {
            role: {
              name: 'platform:management',
              resource: 'global' as const,
              actions: CONSOLE_MANAGEMENT_ACTIONS,
            },
            resource: { kind: 'global' as const },
          },
        ]
        : [],
      ...this.options.owned(uid).map(
        id => ({
          role: {
            name: 'platform:owned',
            resource: 'session' as const,
            actions: [
              'session/list',
              'session/search',
              'session/control',
              'session/page',
              'session/follow',
              'session/projections',
              'workspace/follow',
              'workspace/archiveSession',
              'workspace/unarchiveSession',
              'workspace/pinSession',
              'workspace/unpinSession',
              'aiopsLogs/evaluate',
              'aiopsLogs/archive',
              ...entries.some(entry => entry.identity.manageConsole)
                ? ['aiopsLogs/detail', 'aiopsLogs/evaluate', 'aiopsLogs/archive'] as const
                : [],
            ] as const,
          },
          resource: { kind: 'session' as const, id },
        }),
      ),
    ];
  }
}

