import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { SessionId } from '@deepseek-ai/dsh-session/types';
import { NativeSessionOwnership } from '../src/diagnosis.ts';
const roots: string[] = [];
afterEach(async () => {
  while (roots.length) {
    await rm(roots.pop()!, { recursive: true, force: true });
  }
});

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-native-owner-'));
  roots.push(home);
  const path = join(home, 'owners.json');
  return { path, store: await NativeSessionOwnership.open(path) };
}
it(
  'persists only non-secret ownership and reloads it before account login',
  async () => {
    const { path, store } = await fixture();
    await store.claim(SessionId('native-one'), 7);
    expect(store.owns(SessionId('native-one'), 7)).toBe(true);
    expect(store.owns(SessionId('native-one'), 8)).toBe(false);
    expect(store.sessions(7)).toEqual([SessionId('native-one')]);
    const reloaded = await NativeSessionOwnership.open(path);
    expect(reloaded.owner(SessionId('native-one'))).toBe(7);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(
      { version: 1, sessions: [{ id: 'native-one', uid: 7 }] },
    );
  },
);
it('serializes conflicting claims and never transfers an existing session', async () => {
  const { store, path } = await fixture();
  const id = SessionId('same-session');
  const result = await Promise.allSettled([store.claim(id, 1), store.claim(id, 2)]);
  expect(result.map(item => item.status)).toEqual(['fulfilled', 'rejected']);
  await expect(store.claim(id, 1)).resolves.toBeUndefined();
  expect((await NativeSessionOwnership.open(path)).owner(id)).toBe(1);
  await store.claim(SessionId('next-session'), 2);
  expect(store.owner(SessionId('next-session'))).toBe(2);
});
it('does not grant ownership when persistence fails', async () => {
  const { store, path } = await fixture();
  await mkdir(path);
  await expect(store.claim(SessionId('failed'), 1)).rejects.toThrow();
  expect(store.owner(SessionId('failed'))).toBeUndefined();
});
it(
  'rejects corrupt, ambiguous and unsupported durable ownership records',
  async () => {
    const { path } = await fixture();
    for (const value of [
      null,
      { version: 2, sessions: [] },
      { version: 1, sessions: [{ id: 'one', uid: 0 }] },
      { version: 1, sessions: [{ id: 'one', uid: 1 }, { id: 'one', uid: 2 }] },
    ]) {
      await writeFile(path, JSON.stringify(value));
      await expect(NativeSessionOwnership.open(path)).rejects.toThrow(
        'Invalid native session ownership',
      );
    }
  },
);
