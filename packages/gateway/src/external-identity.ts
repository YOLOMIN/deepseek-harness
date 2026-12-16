import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { NativeDelegation } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Deployment choices for validating platform subjects without a platform identity endpoint. */
export interface ExternalIdentityConfig {
  readonly platformOrigin: string
  readonly platformMcpPath: string
  readonly platformBearerToken: string
  readonly userSubjectKey: string
  readonly consoleAdminUsers: readonly string[]
  readonly requestTimeoutMs: number
}

/** Identity attributes required by the Gateway user pool. */
export interface ExternalIdentity {
  readonly uid: number
  readonly username: string
  readonly role: number
  readonly manageConsole: boolean
}

const SUBJECT_PREFIX = 'su_';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SUBJECT_KEY_PATTERN = /^[0-9a-fA-F]{64}$/u;

/** Check whether the configured subject key is a usable AES-256 key. */
export function hasValidSubjectKey(keyHex: string): boolean {
  return SUBJECT_KEY_PATTERN.test(keyHex);
}

/** Issue a platform-compatible sealed subject for an authenticated connection probe. */
export function sealExternalSubject(loginName: string, keyHex: string): string {
  if (!hasValidSubjectKey(keyHex) || loginName === '') {throw new Error('Invalid platform subject configuration');}
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), nonce);
  const encrypted = cipher.update(loginName, 'utf8');
  const ciphertext = Buffer.concat([encrypted, cipher.final()]);
  return SUBJECT_PREFIX + Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString('base64url');
}

/**
 * Decrypt a platform-sealed subject into the platform login name.
 * The layout is `su_` + base64url(12-byte nonce || ciphertext || 16-byte GCM tag).
 * @param subject - Opaque subject issued by the platform for one user.
 * @param keyHex - Platform `mcp_user_subject_key` as 64 hexadecimal characters.
 * @returns The login name, or `undefined` when the subject is not valid for this key.
 */
export function decryptExternalSubject(subject: string, keyHex: string): string | undefined {
  if (!hasValidSubjectKey(keyHex) || !subject.startsWith(SUBJECT_PREFIX)) {
    return undefined;
  }
  const raw = Buffer.from(subject.slice(SUBJECT_PREFIX.length), 'base64url');
  if (raw.length <= NONCE_BYTES + TAG_BYTES) {
    return undefined;
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), raw.subarray(0, NONCE_BYTES));
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    const plain = Buffer.concat([
      decipher.update(raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
    return plain === '' || /[\x00-\x1f\x7f]/u.test(plain) ? undefined : plain;
  } catch {
    return undefined;
  }
}

/**
 * Ask the platform MCP endpoint whether the user subject is still admitted.
 * @param config - Platform connection settings.
 * @param subject - User delegation supplied by the platform.
 * @returns `true` only when the platform answers a JSON-RPC result.
 */
export async function probePlatformSubject(
  config: ExternalIdentityConfig,
  subject: string,
): Promise<boolean> {
  const response = await fetch(`${config.platformOrigin}${config.platformMcpPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${config.platformBearerToken}`,
      'X-SCMMS-User': subject,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    signal: AbortSignal.timeout(config.requestTimeoutMs),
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

/** Assign stable positive integer uids to platform login names and persist the mapping. */
export class ExternalUserIds {
  private readonly assignments = new Map<string, number>();
  private nextUid = 1;
  private readonly inflight = new Map<string, Promise<number>>();
  private writing: Promise<void> = Promise.resolve();

  private constructor(private readonly file: string) {}

  /**
   * Open the mapping stored next to the Gateway history file.
   * @param file - JSON file holding the login name to uid mapping.
   */
  static async open(file: string): Promise<ExternalUserIds> {
    const ids = new ExternalUserIds(file);
    let text: string;
    try {
      text = await readFile(file, 'utf8');
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return ids;
      }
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

  /**
   * Return the uid of a login name, allocating and persisting a new one on first sight.
   * @param loginName - Platform login name recovered from the sealed subject.
   */
  async assign(loginName: string): Promise<number> {
    const existing = this.assignments.get(loginName);
    if (existing !== undefined) {
      return existing;
    }
    const running = this.inflight.get(loginName);
    if (running !== undefined) {
      return running;
    }
    const task = this.allocate(loginName).finally(() => {
      this.inflight.delete(loginName);
    });
    this.inflight.set(loginName, task);
    return task;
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
 * Resolve Gateway identity attributes for one platform subject through MCP validation.
 * @param config - Platform connection and console administration settings.
 * @param subject - Sealed subject supplied by the platform.
 * @param ids - Stable login name to uid mapping.
 * @throws When the subject cannot be decrypted or the platform rejects it.
 */
export async function resolveExternalIdentity(
  config: ExternalIdentityConfig,
  subject: string,
  ids: ExternalUserIds,
): Promise<ExternalIdentity> {
  const loginName = decryptExternalSubject(subject, config.userSubjectKey);
  if (loginName === undefined) {
    throw new Error('Platform subject cannot be decrypted with the configured key');
  }
  if (!(await probePlatformSubject(config, subject))) {
    throw new Error('Platform identity rejected');
  }
  return {
    uid: await ids.assign(loginName),
    username: loginName,
    role: 0,
    manageConsole: config.consoleAdminUsers.includes(loginName),
  };
}

/** Account mapping for a DSH-local user approved to use platform execution. */
export interface LocalSolutionIdentityConfig {
  readonly localPlatformUsers: Record<string, string>
  readonly userSubjectKey: string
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
    uid: await ids.assign(platformLogin),
    username,
    token: sealExternalSubject(platformLogin, config.userSubjectKey),
    signal,
  };
}
