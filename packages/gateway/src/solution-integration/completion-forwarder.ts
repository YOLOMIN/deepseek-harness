import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { NativeDelegation } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import { NativeTurnStream } from '../session-adapter/sse-event-projector.ts';

/** Shared completion owner for browser and HTTP native diagnosis. */
export class NativeSolutions {
  private readonly pending = new Map<string, Promise<Record<string, unknown> | undefined>>();
  constructor(private readonly push: (delegation: NativeDelegation, input: {
    readonly sessionId: string
    readonly message: string
    readonly text: string
  }) => Promise<Record<string, unknown> | undefined>, private readonly persist?: (
    uid: number, sessionId: string, turn: number, result: Record<string, unknown>,
  ) => Promise<void>) { }

  attach(ctx: Context, agent: Agent, delegation: NativeDelegation): void {
    const turns = new Map<number, {
      stream: NativeTurnStream
      question: string
      toolPushed: boolean
      requests: string[]
    }>();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    ctx.effect(() => () => {
      for (const [key, timer] of timers) {
        clearTimeout(timer);
        this.pending.delete(key);
      }
      timers.clear();
      turns.clear();
    }, 'gateway: native completion receipts');
    ctx.on(
      'agent/inbox/claimed',
      function handleAgentInboxClaimed(payload) {
        if (payload.agent !== agent) {
          return;
        }
        const source = payload.message.source;
        if (source.kind !== 'user' || !('rpcId' in source)) {
          return;
        }
        let turn = turns.get(payload.turn);
        if (turn === undefined) {
          turn = {
            stream: new NativeTurnStream(payload.turn),
            question: '',
            toolPushed: false,
            requests: [],
          };
          turns.set(payload.turn, turn);
        }
        turn.question += payload.message.content.flatMap(
          block => block.type === 'text'
            ? [block.text]
            : [],
        )
          .join(
            '',
          );
        turn.requests.push(source.rpcId);
      },
    );
    ctx.on(
      'session/event',
      (session, event) => {
        if (session !== agent.session || !('turn' in event.data)) {
          return;
        }
        const turn = turns.get(event.data.turn);
        if (turn === undefined) {
          return;
        }
        const frames = turn.stream.event(event);
        if (frames.some(frame => frame.event === 'solution' && frame.data.pushed === true)) {
          turn.toolPushed = true;
        }
        if (!turn.stream.done) {
          return;
        }
        turns.delete(event.data.turn);
        const final = frames.find(frame => frame.event === 'final');
        if (final === undefined || typeof final.data.text !== 'string' || turn.toolPushed
          || delegation.signal.aborted) {
          return;
        }
        const turnNumber = event.data.turn;
        const operation = this.push(
          delegation,
          { sessionId: agent.id, message: turn.question, text: final.data.text },
        )
          .catch(
            () => ({ pushed: false, reason: '方案推送失败，请重试' }),
          )
          .then(
            async (result) => {
              if (result !== undefined && this.persist !== undefined) {
                try {
                  await this.persist(delegation.uid, agent.id, turnNumber, result);
                } catch {
                  return { ...result, receiptPersisted: false };
                }
              }
              return result;
            },
          );
        for (const request of turn.requests) {
          const key = JSON.stringify([agent.id, request]);
          this.pending.set(key, operation);
          const timer = setTimeout(() => {
            if (this.pending.get(key) === operation) {
              this.pending.delete(key);
            }
            timers.delete(key);
          }, 120_000);
          timer.unref();
          timers.set(key, timer);
        }
      },
    );
  }

  async result(
    sessionId: string,
    requestId: string,
  ): Promise<Record<string, unknown> | undefined> {
    return this.pending.get(JSON.stringify([sessionId, requestId]));
  }
}
