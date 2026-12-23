import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-api-gateway';
import type { SessionFollowFrame, SessionPage, SessionWireEvent, SessionWireHeader } from '@deepseek-ai/dsh-api-session-controller/types';
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session';
import { NativeTurnStream } from './sse-event-projector.ts';
import type { SseEvent } from './sse-event.ts';

interface HistoryMessage {
  who: 'user' | 'agent'
  text: string
  time: number
  finishedAt?: number
  tools?: Array<{ name: string; done: boolean }>
}

/** A disposable presentation of native history, never a second transcript store. */
export interface NativeHistory {
  id: string
  title: string
  createdAt: number
  lastActiveAt: number
  messageCount: number
  messages: HistoryMessage[]
  active: boolean
  durationMs: number | null
  question: string
  conclusion: string
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function contentText(value: unknown): string {
  return Array.isArray(value) ? value.flatMap(function projectEntries(block) {
    const item = record(block);
    return item.type === 'text' && typeof item.text === 'string' ? [item.text] : [];
  }).join('') : '';
}

/** Project only human RPC input and append-origin answers, excluding injected context. */
export function projectNativeHistory(
  id: string,
  createdAt: number,
  events: readonly SessionWireEvent[],
  now = Date.now(),
): NativeHistory {
  const messages: HistoryMessage[] = [];
  const seen = new Set<string>();
  const pending: Record<'next-turn' | 'next-step', Array<Record<string, unknown>>> = {
    'next-turn': [],
    'next-step': [],
  };
  const turns = new Map<number, {
    start: number
    end?: number
    completed: boolean
    answer?: HistoryMessage
    calls: Map<string, { name: string; tool: { name: string; done: boolean } }>
  }>();
  let open: number | undefined;
  let latest: number | undefined;
  let durableTitle = '';

  function addUser(message: Record<string, unknown>, time: number): void {
    const source = record(message.source);
    if (source.kind !== 'user' || typeof source.rpcId !== 'string'
      || typeof message.id !== 'string'
      || seen.has(message.id)) {
      return;
    }
    seen.add(message.id);
    messages.push({ who: 'user', text: contentText(message.content), time });
  }
  for (const event of events) {
    const data = record(event.data);
    if (event.type === 'session/title' && typeof data.title === 'string'
      && data.title.trim() !== '') {
      durableTitle = data.title.trim();
    }
    if (event.type === 'turn/start' && typeof data.turn === 'number') {
      open = data.turn;
      turns.set(
        open,
        { start: event.time, completed: false, calls: new Map() },
      );
    } else if (event.type === 'agent/inbox/spliced'
      && (data.target === 'next-turn' || data.target === 'next-step')
      && typeof data.start === 'number'
      && Array.isArray(data.inserted)) {
      const inserted = data.inserted.map(record);
      const removed = pending[data.target].splice(
        data.start,
        typeof data.removedCount === 'number' ? data.removedCount : 0,
        ...inserted,
      );
      for (const message of inserted) {
        addUser(message, event.time);
      }
      if (removed.length > 0 && data.outcome !== 'canceled' && open !== undefined) {
        latest = open;
      }
    } else if (event.type === 'user/message' && event.surfaceOp === 'append') {
      addUser(data, event.time);
    } else if (event.type === 'assistant/message' && event.surfaceOp === 'append'
      && typeof data.turn === 'number') {
      const turn = turns.get(data.turn);
      if (!turn) {
        continue;
      }
      const text = contentText(record(data.message).content);
      if (turn.answer === undefined) {
        turn.answer = { who: 'agent', text, time: event.time };
        messages.push(turn.answer);
      } else {
        turn.answer.text += text;
      }
    } else if (event.type === 'tool/call' && typeof data.turn === 'number'
      && typeof data.name === 'string') {
      const turn = turns.get(data.turn);
      if (!turn) {
        continue;
      }
      if (turn.answer === undefined) {
        turn.answer = { who: 'agent', text: '', time: event.time };
        messages.push(turn.answer);
      }
      const tool = { name: data.name, done: false }
        ;
      (turn.answer.tools ??= []).push(tool);
      if (typeof data.callId === 'string') {
        turn.calls.set(data.callId, { name: data.name, tool });
      }
    } else if (event.type === 'tool/result' && typeof data.turn === 'number') {
      const turn = turns.get(data.turn);
      const message = record(data.message);
      const call = typeof message.toolCallId === 'string'
        ? turn?.calls.get(message.toolCallId)
        : undefined;
      if (turn === undefined || call === undefined) {
        continue;
      }
      turn.calls.delete(message.toolCallId as string);
      call.tool.done = true;
    } else if (event.type === 'turn/end' && typeof data.turn === 'number') {
      const turn = turns.get(data.turn);
      if (turn) {
        turn.end = event.time;
        turn.completed = record(data.reason).kind === 'completed';
        if (turn.answer) {
          turn.answer.finishedAt = event.time;
        }
      }
      if (open === data.turn) {
        open = undefined;
      }
    }
  }
  const last = latest === undefined ? undefined : turns.get(latest);
  const active = last !== undefined && last.end === undefined;
  const firstUser = messages.find(message => message.who === 'user');
  const latestUser = messages.findLast(message => message.who === 'user');
  const hasPending = pending['next-turn'].length > 0 || pending['next-step'].length > 0;
  const title = durableTitle
    || firstUser?.text.replace(/\s+/gu, ' ').trim().slice(0, 80) || '新诊断';
  return {
    id,
    title,
    createdAt: firstUser?.time ?? createdAt,
    lastActiveAt: events.at(-1)?.time ?? createdAt,
    messageCount: messages.length,
    messages,
    active: active || hasPending,
    durationMs: last === undefined || (!active && !last.completed)
      ? null
      : Math.max(0, (last.end ?? now) - last.start),
    question: latestUser?.text ?? title,
    conclusion: last?.answer?.text ?? '',
  };
}

/** Project only user-visible turn results and tool status; internal context and arguments stay private. */
export function projectNativeEvents(events: readonly SessionWireEvent[]): SseEvent[] {
  const turns = new Map<number, NativeTurnStream>();
  const frames: SseEvent[] = [];
  for (const event of events) {
    const data = record(event.data);
    if (event.type === 'turn/start' && typeof data.turn === 'number') {
      turns.set(data.turn, new NativeTurnStream(data.turn));
    }
    if (typeof data.turn !== 'number') {continue;}
    const turn = turns.get(data.turn);
    if (turn !== undefined) {frames.push(...turn.event(event as SessionEvent));}
  }
  return frames;
}

/** Read raw Session events through the caller's non-activating authorized history API. */
export async function readNativeEvents(
  ctx: Context,
  peer: PeerScope,
  id: SessionId,
): Promise<{ header: SessionWireHeader; createdAt: number; events: SessionWireEvent[] }> {
  const control = new AbortController();
  const source = await ctx.typertGateway.stream(
    {
      peer,
      namespace: 'session',
      method: 'follow',
      args: { request: { address: { kind: 'session', sessionId: id }, maxMessages: 100 } },
      signal: control.signal,
    },
  );
  const iterator = source[Symbol.asyncIterator]();
  let snapshot: Extract<SessionFollowFrame, { type: 'snapshot' }>;
  try {
    const first = await iterator.next();
    if (first.done) {
      throw new Error('Native history opening snapshot missing');
    }
    const frame = first.value as SessionFollowFrame;
    if (frame.type !== 'snapshot') {
      throw new Error('Native history opening snapshot invalid');
    }
    snapshot = frame;
  } finally {
    control.abort();
    await iterator.return?.();
  }
  let records = [...snapshot.records];
  let hasMore = snapshot.hasMore;
  while (hasMore) {
    const beforeSeq = records[0]?.event.seq;
    if (beforeSeq === undefined) {
      throw new Error('Native history pagination made no progress');
    }
    const page = await ctx.typertGateway.invoke(
      {
        peer,
        namespace: 'session',
        method: 'page',
        args: {
          request: {
            address: { kind: 'session', sessionId: id },
            throughSeq: snapshot.cursor,
            beforeSeq,
            maxMessages: 100,
          },
        },
      },
    ) as SessionPage;
    if (page.records[0] === undefined || page.records[0].event.seq >= beforeSeq) {
      throw new Error('Native history pagination made no progress');
    }
    records = [...page.records, ...records];
    hasMore = page.hasMore;
  }
  return {
    header: snapshot.header,
    createdAt: snapshot.header.createdAt,
    events: records.map(entry => entry.event),
  };
}

/** Read a fixed log cut through the caller's non-activating authorized history API. */
export async function readNativeHistory(
  ctx: Context,
  peer: PeerScope,
  id: SessionId,
): Promise<NativeHistory> {
  const { createdAt, events } = await readNativeEvents(ctx, peer, id);
  return projectNativeHistory(id, createdAt, events, Date.now());
}
