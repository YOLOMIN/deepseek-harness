import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { createLocalSolutionDelegation, ExternalUserIds } from '../src/external-identity.ts';

it('maps each local user to a plaintext platform account and stable platform-scoped uid', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-local-delegation-'));
  try {
    const ids = await ExternalUserIds.open(join(directory, 'ids.json'));
    const config = { localPlatformUsers: { alice: 'sysadm', bob: 'auditor' }, platformId: 'scmms' };
    const signal = new AbortController().signal;
    const alice = await createLocalSolutionDelegation('alice', config, ids, signal);
    const bob = await createLocalSolutionDelegation('bob', config, ids, signal);
    expect(alice.username).toBe('alice');
    expect(alice.token).toBe('sysadm');
    expect(bob.token).toBe('auditor');
    expect(alice.uid).toBe(await ids.assignScoped('scmms', 'sysadm'));
    expect(bob.uid).toBe(await ids.assignScoped('scmms', 'auditor'));
    expect(alice.uid).not.toBe(bob.uid);
    await expect(createLocalSolutionDelegation('charlie', config, ids, signal)).rejects.toThrow('未配置集中运维账户映射');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
