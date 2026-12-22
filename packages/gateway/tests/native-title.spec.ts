import { Context } from '@deepseek-ai/cordis';
import { Session, SessionId } from '@deepseek-ai/dsh-session';
import { expect, it } from 'vitest';
import { observeNativeTitle } from '../src/session-adapter/title-observer.ts';
import type { SseEvent } from '../src/session-adapter/sse-event.ts';

function titleEvent(title: string, kind: 'fallback' | 'provider' | 'user') {
  return {
    type: 'session/title', seq: 1, time: 1,
    data: { title, source: { kind }, messageSeqs: [] },
  } as never;
}

it('emits provider and user titles immediately without duplicates', async () => {
  const ctx = new Context();
  const session = Session.create(SessionId('native-title'));
  const frames: SseEvent[] = [];
  const titles = observeNativeTitle(
    ctx, session.id, 'fallback prompt', 1000, frame => frames.push(frame),
  );
  ctx.emit('session/event', session, titleEvent('Generated title', 'provider'));
  ctx.emit('session/event', session, titleEvent('Generated title', 'provider'));
  expect(frames).toEqual([
    { event: 'title', data: { sessionId: session.id, title: 'Generated title' } },
  ]);
  ctx.emit('session/event', session, titleEvent('Renamed title', 'user'));
  expect(frames.at(-1)?.data.title).toBe('Renamed title');
  await titles.finish();
  expect(frames).toHaveLength(2);
  titles.dispose();
});

it('waits through a durable fallback and accepts a late provider title', async () => {
  const ctx = new Context();
  const session = Session.create(SessionId('late-title'));
  const frames: SseEvent[] = [];
  const titles = observeNativeTitle(
    ctx, session.id, 'fallback prompt', 1000, frame => frames.push(frame),
  );
  ctx.emit('session/event', session, titleEvent('Fallback title', 'fallback'));
  expect(frames).toEqual([]);
  const finishing = titles.finish();
  ctx.emit('session/event', session, titleEvent('Late generated title', 'provider'));
  await finishing;
  expect(frames).toEqual([
    { event: 'title', data: { sessionId: session.id, title: 'Late generated title' } },
  ]);
  titles.dispose();
});

it('uses a normalized prompt fallback after the configured wait', async () => {
  const ctx = new Context();
  const session = Session.create(SessionId('fallback-title'));
  const frames: SseEvent[] = [];
  const titles = observeNativeTitle(
    ctx, session.id, '  fallback\nprompt  ', 0, frame => frames.push(frame),
  );
  await titles.finish();
  expect(frames).toEqual([
    { event: 'title', data: { sessionId: session.id, title: 'fallback prompt' } },
  ]);
  titles.dispose();
});

it('ignores foreign sessions and resolves disposal without a fallback', async () => {
  const ctx = new Context();
  const session = Session.create(SessionId('owned-title'));
  const foreign = Session.create(SessionId('foreign-title'));
  const frames: SseEvent[] = [];
  const titles = observeNativeTitle(
    ctx, session.id, 'fallback prompt', 1000, frame => frames.push(frame),
  );
  ctx.emit('session/event', foreign, titleEvent('Foreign title', 'provider'));
  expect(frames).toEqual([]);
  const finishing = titles.finish();
  titles.dispose();
  await finishing;
  expect(frames).toEqual([]);
});
