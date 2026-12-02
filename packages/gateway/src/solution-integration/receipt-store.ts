import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

interface Receipt {
  readonly uid: number
  readonly sessionId: string
  readonly turn: number
  readonly result: Record<string, unknown>
}

function sanitize(value: Record<string, unknown>): Record<string, unknown> {
  if (typeof value.pushed !== 'boolean') {
    throw new Error('Invalid native solution receipt');
  }
  if (value.pushed) {
    if (typeof value.id !== 'string' || !/^[A-Za-z0-9-]{1,128}$/u.test(value.id)) {
      throw new Error('Invalid native solution receipt');
    }
    return {
      pushed: true,
      id: value.id,
      ...(typeof value.actions === 'number' && Number.isSafeInteger(value.actions)
        && value.actions >= 0
        ? { actions: value.actions }
        : {}),
    };
  }
  return { pushed: false, reason: '方案未成功推送，请重新发起或联系管理员' };
}

/** Single-writer approval receipts; no transcript, credentials, or arbitrary upstream fields. */
export class NativeReceipts {
  private pending: Promise<void> = Promise.resolve();
  private constructor(
    private readonly path: string,
    private entries: Map<string, Receipt>,
  ) { }

  static async open(path: string): Promise<NativeReceipts> {
    const text = await readFile(path, 'utf8').catch(function handleFailure(error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return undefined;
      }
      throw error;
    });
    const entries = new Map<string, Receipt>();
    if (text !== undefined) {
      const data: unknown = JSON.parse(text);
      if (typeof data !== 'object'
        || data === null
        || !('version' in data)
        || data.version !== 1
        || !('receipts' in data)
        || !Array.isArray(data.receipts)) {
        throw new Error('Invalid native solution receipts');
      }
      for (const value of data.receipts as unknown[]) {
        if (typeof value !== 'object'
          || value === null) { throw new Error('Invalid native solution receipts'); }
        const entry = value as Record<string, unknown>;
        if (typeof entry.uid !== 'number'
          || !Number.isSafeInteger(entry.uid)
          || entry.uid <= 0
          || typeof entry.sessionId !== 'string'
          || entry.sessionId.trim() === ''
          || typeof entry.turn !== 'number'
          || !Number.isSafeInteger(entry.turn)
          || entry.turn < 0
          || typeof entry.result !== 'object'
          || entry.result === null
          || Array.isArray(entry.result)) {
          throw new Error('Invalid native solution receipts');
        }
        const key = JSON.stringify([entry.uid, entry.sessionId, entry.turn]);
        if (entries.has(key)) {
          throw new Error('Duplicate native solution receipt');
        }
        entries.set(
          key,
          {
            uid: entry.uid,
            sessionId: entry.sessionId,
            turn: entry.turn,
            result: sanitize(entry.result as Record<string, unknown>),
          },
        );
      }
    }
    return new NativeReceipts(path, entries);
  }

  get(uid: number, sessionId: string, turn: number): Record<string, unknown> | undefined {
    const value = this.entries.get(JSON.stringify([uid, sessionId, turn]))?.result;
    return value === undefined ? undefined : { ...value };
  }

  save(
    uid: number,
    sessionId: string,
    turn: number,
    result: Record<string, unknown>,
  ): Promise<void> {
    const receipt: Receipt = { uid, sessionId, turn, result: sanitize(result) };
    if (!Number.isSafeInteger(uid) || uid <= 0 || sessionId.trim() === ''
      || !Number.isSafeInteger(turn)
      || turn < 0) {
      return Promise.reject(new Error('Invalid native solution receipt identity'));
    }
    const operation = this.pending.then(
      async () => {
        const key = JSON.stringify([uid, sessionId, turn]);
        const old = this.entries.get(key);
        if (old !== undefined) {
          if (JSON.stringify(old.result) !== JSON.stringify(receipt.result)) {
            throw new Error('Native solution receipt cannot be replaced');
          }
          return;
        }
        const next = new Map(this.entries).set(key, receipt);
        await mkdir(dirname(this.path), { recursive: true });
        const temporary = `${this.path}.${randomUUID()}.tmp`;
        await writeFile(
          temporary,
          JSON.stringify({ version: 1, receipts: [...next.values()] }),
          { flag: 'wx', mode: 0o600 },
        );
        try {
          await rename(temporary, this.path);
        } catch (error) {
          await unlink(temporary);
          throw error;
        }
        this.entries = next;
      },
    );
    this.pending = operation.catch(() => undefined);
    return operation;
  }
}
