import type { Context } from '@deepseek-ai/cordis';
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session';
import type { SseEvent } from './sse-event.ts';

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/** Observe one admitted session until its durable title or bounded fallback settles.
 * @param ctx - event owner; the returned disposer removes this request's listener.
 * @param sessionId - exact native session admitted by the chat handler.
 * @param fallbackTitle - first user prompt used only after the post-turn wait.
 * @param timeoutMs - maximum post-turn wait for a provider or user title.
 * @param emit - title frame consumer belonging to this HTTP request.
 * @returns request-scoped completion and disposal controls.
 */
export function observeNativeTitle(
  ctx: Context,
  sessionId: SessionId,
  fallbackTitle: string,
  timeoutMs: number,
  emit: (frame: SseEvent) => void,
): {
  readonly done: Promise<void>
  finish(): Promise<void>
  dispose(): void
} {
  const emitted = new Set<string>();
  let finishing = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let complete!: () => void;
  const done = new Promise<void>((resolve) => {
    complete = resolve;
  });

  function publish(title: string): void {
    if (disposed || emitted.has(title)) {
      return;
    }
    emitted.add(title);
    emit({ event: 'title', data: { sessionId, title } });
  }

  function dispose(): void {
    if (disposed) {
      return;
    }
    disposed = true;
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    cleanup();
    complete();
  }

  const cleanup = ctx.on('session/event', (session, event: SessionEvent) => {
    if (session.id !== sessionId || event.type !== 'session/title' || disposed) {
      return;
    }
    const data = record(event.data);
    const kind = record(data.source).kind;
    if ((kind !== 'provider' && kind !== 'user') || typeof data.title !== 'string') {
      return;
    }
    const title = data.title.trim();
    if (title === '') {
      return;
    }
    publish(title);
    if (finishing) {
      dispose();
    }
  });

  function finish(): Promise<void> {
    if (disposed) {
      return done;
    }
    if (finishing) {
      return done;
    }
    finishing = true;
    if (emitted.size > 0) {
      dispose();
      return done;
    }
    timer = setTimeout(() => {
      const title = fallbackTitle.replace(/\s+/gu, ' ').trim().slice(0, 80) || '新诊断';
      publish(title);
      dispose();
    }, timeoutMs);
    timer.unref();
    return done;
  }

  return { done, finish, dispose };
}
