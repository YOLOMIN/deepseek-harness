/** Native turn presentation in the existing platform Copilot SSE protocol. */
import type { AssistantStreamFrame } from '@deepseek-ai/dsh-agent';
import type { SessionEvent } from '@deepseek-ai/dsh-session';
import type { SseEvent } from './sse-event.ts';

/** One adapter belongs to one admitted turn, never to a shared Host or user pool. */
export class NativeTurnStream {
  private readonly calls = new Map<string, string>();
  private readonly callArguments = new Map<string, string>();
  private readonly solutions = new Set<string>();
  private readonly attempts = new Map<string, {
    revision: number
    nextIndex: number
    closed: boolean
  }>();
  private text = '';
  private settled = false;
  /** @param turn - exact turn selected by the owning prompt driver. */
  constructor(private readonly turn: number) { }

  /** Translate transient text without exposing tool arguments.
   * @param frame - ordered publication from the selected Agent only.
   * @returns compatible text or thinking deltas.
   */
  assistant(frame: AssistantStreamFrame): SseEvent[] {
    if (this.settled) {
      return [];
    }
    if (frame.type === 'start') {
      if (frame.turn === this.turn && !this.attempts.has(frame.attemptId)) {
        this.attempts.set(
          frame.attemptId,
          { revision: frame.revision, nextIndex: 0, closed: false },
        );
      }
      return [];
    }
    const attempt = this.attempts.get(frame.attemptId);
    if (!attempt || attempt.closed || frame.revision <= attempt.revision
      || frame.index !== attempt.nextIndex) {
      return [];
    }
    attempt.revision = frame.revision;
    if (frame.type === 'end') {
      attempt.closed = true;
      return [];
    }
    attempt.nextIndex += 1;
    if (frame.chunk.type === 'text-delta' || frame.chunk.type === 'reasoning-delta') {
      return [
        {
          event: 'delta',
          data: {
            kind: frame.chunk.type === 'text-delta'
              ? 'text'
              : 'thinking',
            text: frame.chunk.text,
          },
        },
      ];
    }
    return [];
  }

  /** Translate this turn's durable tool and terminal events.
   * @param event - event from the selected Session only.
   * @returns platform frames; cancellation and failure never fabricate success.
   */
  event(event: SessionEvent): SseEvent[] {
    if (this.settled) {
      return [];
    }
    if (event.type === 'approval/asked') {
      const callId = event.data.callId;
      if (callId === undefined || !this.calls.has(callId)) {
        return [];
      }
      return [{
        event: 'permission',
        data: {
          requestId: callId,
          tool: event.data.toolName,
          kind: '执行确认',
          input: this.callArguments.get(callId) ?? '',
          reason: event.data.reason ?? '',
        },
      }];
    }
    if (!('turn' in event.data) || event.data.turn !== this.turn) {
      return [];
    }
    switch (event.type) {
      case 'assistant/message':
        this.text += event.data.message.content.flatMap(
          block => block.type === 'text'
            ? [block.text]
            : [],
        )
          .join(
            '',
          );
        return [];
      case 'tool/call':
        this.calls.set(event.data.callId, event.data.name);
        this.callArguments.set(event.data.callId, event.data.arguments);
        return [
          {
            event: 'tool',
            data: { phase: 'call', name: event.data.name, callId: event.data.callId },
          },
        ];
      case 'tool/result': {
        const message = event.data.message;
        const name = this.calls.get(message.toolCallId);
        if (name === undefined) {
          return [];
        }
        this.calls.delete(message.toolCallId);
        this.callArguments.delete(message.toolCallId);
        const frames: SseEvent[] = [
          {
            event: 'tool',
            data: {
              phase: 'result',
              name,
              callId: message.toolCallId,
              isError: message.isError === true,
            },
          },
        ];
        if (message.isError || !/(?:^|__)node-cmd-exec$/u.test(name)) {
          return frames;
        }
        const text = message.content.flatMap(
          block => block.type === 'text'
            ? [block.text]
            : [],
        )
          .join(
            '\n',
          );
        const id = /(?:^|\n)solution_id:\s*([A-Za-z0-9-]+)/u.exec(text)?.[1];
        if (id !== undefined && !this.solutions.has(id)) {
          this.solutions.add(id);
          frames.push(
            { event: 'solution', data: { pushed: true, id, actions: 1, source: 'mcp' } },
          );
        }
        return frames;
      }
      case 'turn/end': {
        this.settled = true;
        const reason = event.data.reason;
        if (reason.kind === 'completed') {
          return [{ event: 'final', data: { text: this.text } }];
        }
        if (reason.kind === 'aborted') {
          return [
            { event: 'status', data: { cancelled: true, message: 'Diagnosis cancelled' } },
          ];
        }
        return [
          {
            event: 'error',
            data: {
              message: reason.kind === 'error'
                ? reason.error.message
                : `Diagnosis ended without completion: ${reason.kind}`,
            },
          },
        ];
      }
      default: return [];
    }
  }
  /** Whether a durable terminal event has settled this adapter. */
  get done(): boolean {
    return this.settled;
  }
}
