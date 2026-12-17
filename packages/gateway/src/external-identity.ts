import type { NativeDelegation } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { PlatformConnection } from './platform-registry.ts';

/** Identity attributes required by the Gateway user pool. */
export interface ExternalIdentity {
  readonly uid: number
  readonly username: string
  readonly role: number
  readonly manageConsole: boolean
}

/**
 * Ask the platform MCP endpoint whether the plaintext account is admitted.
 * @param connection - Current runtime platform connection.
 * @param username - Platform account supplied by the chat request.
 * @returns `true` only when the platform answers a JSON-RPC result.
 */
export async function probePlatformUser(
  connection: PlatformConnection,
  username: string,
): Promise<boolean> {
  const response = await fetch(`${connection.origin}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${connection.mcpToken}`,
      user: username,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let reply: { readonly result?: unknown };
  try {
    reply = JSON.parse(text) as { readonly result?: unknown };
  } catch {
    return false;
  }
  return response.ok && reply.result !== undefined;
}

interface ExternalUserIdFile {
  readonly nextUid: number
  readonly users: Record<string, number>
}

/** Assign stable positive integer uids to platform-scoped login names and persist the mapping. */
export class ExternalUserIds {
  private readonly assignments = new Map<string, number>();
  private nextUid = 1;
  private readonly inflight = new Map<string, Promise<number>>();
  private writing: Promise<void> = Promise.resolve();

  private constructor(private readonly file: string) {}

  /** Open the mapping stored next to the Gateway history file. */
  static async open(file: string): Promise<ExternalUserIds> {
    const ids = new ExternalUserIds(file);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {return ids;}
      throw error;
    }
    const parsed = JSON.parse(text) as Partial<ExternalUserIdFile>;
    const users = parsed.users ?? {};
    for (const [name, uid] of Object.entries(users)) {
      if (!Number.isSafeInteger(uid) || uid <= 0) {
        throw new Error(`external user id file ${file} contains an invalid uid for ${name}`);
      }
      ids.assignments.set(name, uid);
      ids.nextUid = Math.max(ids.nextUid, uid + 1);
    }
    if (parsed.nextUid !== undefined && Number.isSafeInteger(parsed.nextUid)) {
      ids.nextUid = Math.max(ids.nextUid, parsed.nextUid);
    }
    return ids;
  }

  /** Return the uid of a login name, allocating and persisting a new one on first sight. */
  async assign(loginName: string): Promise<number> {
    const existing = this.assignments.get(loginName);
    if (existing !== undefined) {return existing;}
    const running = this.inflight.get(loginName);
    if (running !== undefined) {return running;}
    const task = this.allocate(loginName).finally(() => {
      this.inflight.delete(loginName);
    });
    this.inflight.set(loginName, task);
    return task;
  }

  /** Resolve the account that owns a native session within the authenticated platform. */
  loginFor(platformId: string, uid: number | undefined): string | undefined {
    if (uid === undefined) {return undefined;}
    const scoped = [...this.assignments].find(([name, id]) => id === uid && name.startsWith(`${platformId}:`));
    if (scoped !== undefined) {return scoped[0].slice(platformId.length + 1);}
    if (platformId === 'scmms') {
      return [...this.assignments].find(([name, id]) => id === uid && !name.includes(':'))?.[0];
    }
    return undefined;
  }

  /** Assign a platform-scoped uid while preserving a legacy unscoped account mapping. */
  async assignScoped(platformId: string, loginName: string): Promise<number> {
    const scoped = `${platformId}:${loginName}`;
    const existing = this.assignments.get(scoped);
    if (existing !== undefined) {return existing;}
    const legacy = platformId === 'scmms' ? this.assignments.get(loginName) : undefined;
    if (legacy !== undefined) {
      this.assignments.set(scoped, legacy);
      await this.persist();
      return legacy;
    }
    return this.assign(scoped);
  }

  private async allocate(loginName: string): Promise<number> {
    const uid = this.nextUid;
    this.nextUid += 1;
    this.assignments.set(loginName, uid);
    await this.persist();
    return uid;
  }

  private persist(): Promise<void> {
    this.writing = this.writing.then(async () => {
      const payload: ExternalUserIdFile = {
        nextUid: this.nextUid,
        users: Object.fromEntries(this.assignments),
      };
      await mkdir(dirname(this.file), { recursive: true });
      const temporary = `${this.file}.tmp`;
      await writeFile(temporary, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      await rename(temporary, this.file);
    });
    return this.writing;
  }
}

/**
 * Resolve Gateway identity attributes for one plaintext platform account through MCP validation.
 * @param connection - Current runtime platform connection.
 * @param username - Plaintext account supplied by the platform.
 * @param ids - Stable platform-account to uid mapping.
 * @throws When the account is not configured or the platform rejects it.
 */
export async function resolveExternalIdentity(
  connection: PlatformConnection,
  username: string,
  ids: ExternalUserIds,
): Promise<ExternalIdentity> {
  if (!connection.enabled) {
    throw new Error('Platform connection is disabled');
  }
  if (connection.accounts.length > 0 && !connection.accounts.includes(username)) {
    throw new Error('Platform account is not allowed');
  }
  if (!(await probePlatformUser(connection, username))) {
    throw new Error('Platform identity rejected');
  }
  return {
    uid: await ids.assignScoped(connection.id, username),
    username,
    role: 0,
    manageConsole: false,
  };
}

/** Account mapping for a DSH-local user approved to use platform execution. */
export interface LocalSolutionIdentityConfig {
  readonly localPlatformUsers: Record<string, string>
  readonly platformId?: string
}

/** Build a local-user delegation only from an explicit platform-account mapping. */
export async function createLocalSolutionDelegation(
  username: string,
  config: LocalSolutionIdentityConfig,
  ids: ExternalUserIds,
  signal: AbortSignal,
): Promise<NativeDelegation> {
  const platformLogin = config.localPlatformUsers[username];
  if (platformLogin === undefined) {
    throw new Error(`本地账户 ${username} 未配置集中运维账户映射`);
  }
  return {
    uid: await ids.assignScoped(config.platformId ?? 'scmms', platformLogin),
    username,
    token: platformLogin,
    signal,
  };
}
