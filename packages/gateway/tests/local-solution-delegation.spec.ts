import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { decryptExternalSubject, ExternalUserIds } from '../src/external-identity.ts';

it('maps each local user to an explicit platform account and stable local uid', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-local-delegation-'));
  try {
    const identity = await import('../src/external-identity.ts');
    const create = Reflect.get(identity, 'createLocalSolutionDelegation') as (
      username: string,
      config: { localPlatformUsers: Record<string, string>; userSubjectKey: string },
      ids: ExternalUserIds,
      signal: AbortSignal,
    ) => Promise<{ uid: number; username: string; token: string; signal: AbortSignal }>;
    expect(create).toBeTypeOf('function');
    const ids = await ExternalUserIds.open(join(directory, 'ids.json'));
    const key = 'ab'.repeat(32);
    const config = { localPlatformUsers: { alice: 'sysadm', bob: 'auditor' }, userSubjectKey: key };
    const signal = new AbortController().signal;
    const alice = await create('alice', config, ids, signal);
    const bob = await create('bob', config, ids, signal);
    expect(alice.username).toBe('alice');
    expect(alice.uid).toBe(await ids.assign('sysadm'));
    expect(bob.uid).toBe(await ids.assign('auditor'));
    expect(alice.uid).not.toBe(bob.uid);
    expect(decryptExternalSubject(alice.token, key)).toBe('sysadm');
    expect(decryptExternalSubject(bob.token, key)).toBe('auditor');
    await expect(create('charlie', config, ids, signal)).rejects.toThrow('未配置集中运维账户映射');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
