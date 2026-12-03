import { describe, expect, it } from 'vitest';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  ExternalUserIds,
  decryptExternalSubject,
  hasValidSubjectKey,
  probePlatformSubject,
  resolveExternalIdentity,
  type ExternalIdentityConfig,
} from '../src/external-identity.ts';

const KEY = randomBytes(32).toString('hex');

/** Seal a login name with the platform subject layout. */
function seal(loginName: string, keyHex: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), nonce);
  const encrypted = Buffer.concat([cipher.update(loginName, 'utf8'), cipher.final()]);
  const raw = Buffer.concat([nonce, encrypted, cipher.getAuthTag()]);
  return `su_${raw.toString('base64url')}`;
}

/** Start a fake platform MCP endpoint that admits only the expected subject. */
async function fakePlatform(validSubject: string): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    if (req.headers['x-scmms-user'] !== validSubject) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { capabilities: {} } }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${address.port}` };
}

function settings(origin: string, admins: readonly string[] = []): ExternalIdentityConfig {
  return {
    platformOrigin: origin,
    platformMcpPath: '/mcp',
    platformBearerToken: 'platform-token',
    userSubjectKey: KEY,
    consoleAdminUsers: admins,
    requestTimeoutMs: 5000,
  };
}

describe('external identity through the platform MCP endpoint', () => {
  it('decrypts sealed subjects and rejects foreign or malformed subjects', () => {
    const subject = seal('sysadm', KEY);
    expect(decryptExternalSubject(subject, KEY)).toBe('sysadm');
    expect(decryptExternalSubject(subject, randomBytes(32).toString('hex'))).toBeUndefined();
    expect(decryptExternalSubject('sysadm', KEY)).toBeUndefined();
    expect(decryptExternalSubject(subject, 'not-a-key')).toBeUndefined();
    expect(hasValidSubjectKey(KEY)).toBe(true);
    expect(hasValidSubjectKey('')).toBe(false);
  });

  it('accepts a subject only when the platform answers a JSON-RPC result', async () => {
    const subject = seal('sysadm', KEY);
    const { server, origin } = await fakePlatform(subject);
    try {
      expect(await probePlatformSubject(settings(origin), subject)).toBe(true);
      expect(await probePlatformSubject(settings(origin), seal('other', KEY))).toBe(false);
    } finally {
      server.close();
    }
  });

  it('assigns stable uids and persists the mapping', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-external-ids-'));
    const file = join(directory, 'nested', 'external-user-ids.json');
    const ids = await ExternalUserIds.open(file);
    const first = await ids.assign('sysadm');
    const second = await ids.assign('operator');
    expect(first).toBe(1);
    expect(second).toBe(2);
    expect(await ids.assign('sysadm')).toBe(first);
    const reopened = await ExternalUserIds.open(file);
    expect(await reopened.assign('sysadm')).toBe(first);
    expect(await reopened.assign('third')).toBe(3);
  });

  it('rejects a corrupted mapping instead of reusing invalid uids', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-external-ids-'));
    const file = join(directory, 'external-user-ids.json');
    await writeFile(file, JSON.stringify({ nextUid: 2, users: { sysadm: -1 } }), 'utf8');
    await expect(ExternalUserIds.open(file)).rejects.toThrow('invalid uid');
  });

  it('resolves login names and grants console management only to configured admins', async () => {
    const subject = seal('sysadm', KEY);
    const { server, origin } = await fakePlatform(subject);
    const directory = await mkdtemp(join(tmpdir(), 'dsh-external-ids-'));
    const ids = await ExternalUserIds.open(join(directory, 'external-user-ids.json'));
    try {
      const identity = await resolveExternalIdentity(settings(origin, ['sysadm']), subject, ids);
      expect(identity).toEqual({ uid: 1, username: 'sysadm', role: 0, manageConsole: true });
      const again = await resolveExternalIdentity(settings(origin), subject, ids);
      expect(again.manageConsole).toBe(false);
      expect(again.uid).toBe(identity.uid);
    } finally {
      server.close();
    }
  });

  it('rejects subjects that cannot be decrypted before calling the platform', async () => {
    const ids = await ExternalUserIds.open(join(await mkdtemp(join(tmpdir(), 'dsh-external-ids-')), 'ids.json'));
    await expect(resolveExternalIdentity(settings('http://127.0.0.1:1'), 'su_invalid', ids))
      .rejects.toThrow('cannot be decrypted');
  });
});
