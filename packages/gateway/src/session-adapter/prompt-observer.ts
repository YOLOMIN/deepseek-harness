import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-api-session-controller';
import { NativeTurnStream } from './sse-event-projector.ts';
import type { SseEvent } from './sse-event.ts';

/** Observe one admitted request, including input discarded before a turn can claim it. */
export function observeNativePrompt(
  ctx: Context,
  target: Agent | SessionId,
  requestId: string,
  emit: (frame: SseEvent) => void,
): {
  readonly done: Promise<void>
  cancel(): void
  dispose(): void
} {
  let agent = typeof target === 'string' ? undefined : target;
  const sessionId = typeof target === 'string' ? target : target.id;
  let turn: number | undefined;
  let stream: NativeTurnStream | undefined;
  let finished = false;
  let complete!: () => void;
  const done = new Promise<void>((resolve) => {
    complete = resolve;
  });
  const matches = (message: UserMessage): boolean => message.source.kind === 'user' && 'rpcId' in message.source
    && message.source.rpcId === requestId;
  const cleanups: Array<() => void> = [];

  function dispose(): void {
    if (finished) {
      return;
    }
    finished = true;
    for (const cleanup of cleanups) {
      cleanup();
    }
    complete();
  }

  function publish(frames: SseEvent[]): void {
    for (const frame of frames) {
      emit(frame);
    }
    if (stream?.done) {
      dispose();
    }
  }
  cleanups.push(
    ctx.on(
      'agent/inbox/claimed',
      function handleAgentInboxClaimed(payload) {
        if (payload.agent.id !== sessionId || !matches(payload.message) || stream !== undefined
          || (agent !== undefined && payload.agent !== agent)) {
          return;
        }
        agent = payload.agent;
        turn = payload.turn;
        stream = new NativeTurnStream(payload.turn);
      },
    ),
  );
  cleanups.push(
    ctx.on(
      'agent/inbox/discarded',
      function handleAgentInboxDiscarded(payload) {
        if (payload.agent.id !== sessionId || (agent !== undefined && payload.agent !== agent)
          || stream !== undefined
          || !matches(payload.message)) {
          return;
        }
        emit(
          {
            event: 'status',
            data: { cancelled: true, message: 'Diagnosis input cancelled before execution' },
          },
        );
        dispose();
      },
    ),
  );
  cleanups.push(ctx.on('agent/assistant-stream', (payload) => {
    if (payload.agent === agent && stream !== undefined) {
      publish(stream.assistant(payload.frame));
    }
  }));
  cleanups.push(ctx.on('session/event', (session, event) => {
    if (session === agent?.session && stream !== undefined) {
      publish(stream.event(event));
    }
  }));
  cleanups.push(
    ctx.on(
      'session/disposed',
      function handleSessionDisposed(session) {
        if (agent === undefined || session.id !== sessionId || session !== agent.session) {
          return;
        }
        if (!finished) {
          emit(
            { event: 'error', data: { message: 'Diagnosis runtime closed before completion' } },
          );
        }
        dispose();
      },
    ),
  );

  function cancel(): void {
    if (finished) {
      return;
    }
    const live = agent ?? ctx.agents.get(sessionId);
    if (live === undefined) {
      return;
    }
    if (turn === undefined) {
      const pending = [...live.inbox.nextTurn, ...live.inbox.nextStep].find(matches);
      if (pending !== undefined) {
        live.inbox.remove(pending.id);
      }
      return;
    }
    // oxlint-disable-next-line typescript/no-deprecated -- Existing cancellation lookup; migrating session reads is outside this refactor.
    const events = live.session.snapshotEvents();
    const boundary = events.findLast(
      event => event.type === 'turn/start'
        || event.type === 'turn/end',
    );
    if (boundary?.type === 'turn/start' && boundary.data.turn === turn) {
      live.cancel({ kind: 'user' }, { keepInbox: true });
    }
  }
  return { done, cancel, dispose };
}
