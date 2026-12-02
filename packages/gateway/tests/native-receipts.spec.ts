import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { NativeReceipts } from '../src/solution-integration/receipt-store.ts';
it(
  'restores isolated immutable receipts and excludes arbitrary secret fields',
  async () => {
    const home = await mkdtemp(join(tmpdir(), 'native-receipts-'));
    try {
      const path = join(home, 'receipts.json');
      const store = await NativeReceipts.open(path);
      await Promise.all(
        [
          store.save(
            7,
            's1',
            1,
            {
              pushed: true,
              id: 'solution-1',
              token: 'never-persist',
              page: 'https://example.test/?secret=never-persist',
            },
          ),
          store.save(8, 's2', 1, { pushed: false, reason: 'never-persist' }),
        ],
      );
      expect(await readFile(path, 'utf8')).not.toContain('never-persist');
      const restored = await NativeReceipts.open(path);
      expect(restored.get(7, 's1', 1)).toEqual({ pushed: true, id: 'solution-1' });
      expect(restored.get(8, 's1', 1)).toBeUndefined();
      await expect(restored.save(7, 's1', 1, { pushed: true, id: 'replacement' })).rejects.toThrow(
        'cannot be replaced',
      );
      await writeFile(path, '{"version":2,"receipts":[]}');
      await expect(NativeReceipts.open(path)).rejects.toThrow('Invalid');
    } finally {
      await rm(home, { recursive: true, force: true });
    }
  },
);
