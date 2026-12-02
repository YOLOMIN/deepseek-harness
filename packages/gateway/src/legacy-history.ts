/** Read-only transcripts from the retired Gateway ACP executor. */
import { readFile } from 'node:fs/promises';
import type { NativeHistory } from './session-adapter/history-projection.ts';

/** Read legacy transcripts without creating an executor or changing their files.
 * @param path - user-specific historical transcript path.
 * @returns historical conversation projections.
 */
export async function readLegacyHistory(path: string): Promise<NativeHistory[]> {
  let raw: string;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) {
    throw new Error('Invalid legacy diagnosis history');
  }
  return parsed.map(
    function projectLegacySession(value: Record<string, unknown>): NativeHistory {
      if (typeof value.id !== 'string' || !Array.isArray(value.messages)
        || typeof value.lastActiveAt !== 'number') {
        throw new Error('Invalid legacy diagnosis session');
      }
      const messages = value.messages as NativeHistory['messages'];
      const first = messages.find(message => message.who === 'user');
      const last = messages.findLast(message => message.who === 'user');
      const answer = messages.findLast(message => message.who === 'agent');
      return {
        id: value.id,
        title: typeof value.title === 'string' ? value.title : first?.text ?? value.id,
        createdAt: first?.time ?? value.lastActiveAt,
        lastActiveAt: value.lastActiveAt,
        messageCount: messages.length,
        messages,
        active: false,
        durationMs: last === undefined || answer === undefined
          ? null
          : Math.max(0, (answer.finishedAt ?? value.lastActiveAt) - last.time),
        question: last?.text ?? '',
        conclusion: answer?.text ?? '',
      };
    },
  );
}
