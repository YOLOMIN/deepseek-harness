import { describe, expect, it } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  ExternalUserIds,
  probePlatformUser,
  resolveExternalIdentity,
} from '../src/external-identity.ts';
import type { PlatformConnection } from '../src/platform-registry.ts';

const platform = (origin: string): PlatformConnection => ({
  id: 'scmms', name: '集中运维', origin, mcpToken: 'platform-token',
  inboundTokens: [], workspaceName: '集中运维', accounts: ['sysadm', 'agentadm'], agentPresets: [], managementUser: 'agentadm', enabled: true,
});

async function fakePlatform(expectedUser: string) {
  const calls: Array<Record<string, string | undefined>> = [];
  const server = createServer((req, res) => {
    calls.push({ authorization: req.headers.authorization, user: req.headers.user as string | undefined, legacy: req.headers['x-scmms-user'] as string | undefined });
    if (req.headers.user !== expectedUser) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { capabilities: {} } }));
  });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const address = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${address.port}`, calls };
}

async function stop(server: Server): Promise<void> {
  await new Promise<void>(resolve => server.close(() => resolve()));
}

describe('external identity through the platform MCP endpoint', () => {
  it('passes the plaintext user without a legacy header or identity request', async () => {
    const fake = await fakePlatform('sysadm');
    try {
      expect(await probePlatformUser(platform(fake.origin), 'sysadm')).toBe(true);
      expect(await probePlatformUser(platform(fake.origin), 'secadm')).toBe(false);
      expect(fake.calls[0]).toEqual({ authorization: 'Bearer platform-token', user: 'sysadm', legacy: undefined });
    } finally {
      await stop(fake.server);
    }
  });

  it('assigns stable uids scoped by platform and account', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-external-ids-'));
    const ids = await ExternalUserIds.open(join(directory, 'external-user-ids.json'));
    const scmms = await ids.assignScoped('scmms', 'sysadm');
    const fanyun = await ids.assignScoped('fanyun', 'sysadm');
    expect(scmms).not.toBe(fanyun);
    expect(await ids.assignScoped('scmms', 'sysadm')).toBe(scmms);
    const reopened = await ExternalUserIds.open(join(directory, 'external-user-ids.json'));
    expect(await reopened.assignScoped('fanyun', 'sysadm')).toBe(fanyun);
  });

  it('migrates a legacy uid only to scmms and never to another platform', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-external-ids-'));
    const ids = await ExternalUserIds.open(join(directory, 'external-user-ids.json'));
    const legacy = await ids.assign('sysadm');
    expect(await ids.assignScoped('scmms', 'sysadm')).toBe(legacy);
    expect(await ids.assignScoped('fanyun', 'sysadm')).not.toBe(legacy);
  });

  it('resolves the verified plaintext account without a subject key', async () => {
    const fake = await fakePlatform('agentadm');
    const ids = await ExternalUserIds.open(join(await mkdtemp(join(tmpdir(), 'dsh-external-ids-')), 'ids.json'));
    try {
      const identity = await resolveExternalIdentity(platform(fake.origin), 'agentadm', ids);
      expect(identity).toEqual({ uid: 1, username: 'agentadm', role: 0, manageConsole: false });
      await expect(resolveExternalIdentity(platform(fake.origin), 'secadm', ids)).rejects.toThrow('not allowed');
    } finally {
      await stop(fake.server);
    }
  });

  it('rejects a disabled platform before contacting MCP', async () => {
    const ids = await ExternalUserIds.open(join(await mkdtemp(join(tmpdir(), 'dsh-external-ids-')), 'ids.json'));
    const disabled = { ...platform('http://127.0.0.1:1'), enabled: false };
    await expect(resolveExternalIdentity(disabled, 'sysadm', ids)).rejects.toThrow('disabled');
  });

  it('rejects a corrupted mapping instead of reusing invalid uids', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'dsh-external-ids-'));
    const file = join(directory, 'external-user-ids.json');
    await writeFile(file, JSON.stringify({ nextUid: 2, users: { 'scmms:sysadm': -1 } }), 'utf8');
    await expect(ExternalUserIds.open(file)).rejects.toThrow('invalid uid');
  });
});
