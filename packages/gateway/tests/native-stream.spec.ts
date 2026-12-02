import { expect, it } from 'vitest';
import { LlmAttemptId, ToolCallId, createAssistantMessage, createToolResultMessage } from '@deepseek-ai/dsh-llm';
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session';
import { NativeTurnStream } from '../src/session-adapter/sse-event-projector.ts';

function event<T extends SessionEvent['type']>(
  type: T,
  data: Extract<SessionEvent, { type: T }>['data'],
): SessionEvent {
  return {
    type,
    data,
    seq: SessionSeq(1),
    time: 1,
    ...(['assistant/message', 'tool/result'].includes(type) ? { surfaceOp: 'append' } : {}),
  } as SessionEvent;
}
it(
  'streams deltas once and uses durable text for the final answer',
  () => {
    const stream = new NativeTurnStream(2);
    const attemptId = LlmAttemptId('attempt');
    stream.assistant({ type: 'start', attemptId, revision: 1, turn: 2, step: 1 });
    const chunk = {
      type: 'chunk' as const,
      attemptId,
      revision: 2,
      index: 0,
      time: 1,
      chunk: { type: 'text-delta' as const, index: 0, text: 'partial' },
    };
    expect(stream.assistant(chunk)).toEqual(
      [{ event: 'delta', data: { kind: 'text', text: 'partial' } }],
    );
    expect(stream.assistant(chunk)).toEqual([]);
    expect(
      stream.assistant(
        {
          ...chunk,
          revision: 3,
          index: 1,
          chunk: { type: 'reasoning-delta', index: 1, text: 'analysis' },
        },
      ),
    ).toEqual(
      [{ event: 'delta', data: { kind: 'thinking', text: 'analysis' } }],
    );
    stream.event(
      event(
        'assistant/message',
        {
          turn: 2,
          step: 1,
          message: createAssistantMessage(
            {
              content: [{ type: 'text', text: 'durable answer' }],
              source: { provider: 'probe', model: 'probe' },
            },
          ),
          stream: [],
        },
      ),
    );
    expect(stream.event(event('turn/end', { turn: 2, reason: { kind: 'completed' } })))
      .toEqual(
        [{ event: 'final', data: { text: 'durable answer' } }],
      );
    expect(stream.done).toBe(true);
    expect(stream.assistant({ ...chunk, index: 2 })).toEqual([]);
    expect(stream.event(event('turn/end', { turn: 2, reason: { kind: 'completed' } })))
      .toEqual(
        [],
      );
  },
);
it(
  'pairs results and emits approval only for a successful remediation tool',
  () => {
    const stream = new NativeTurnStream(1);
    const callId = ToolCallId('remediation');
    expect(
      stream.event(
        event(
          'tool/call',
          {
            turn: 1,
            step: 1,
            callId,
            name: 'mcp__ks-scmms-ops__node-cmd-exec',
            arguments: '{"private":"not forwarded"}',
          },
        ),
      ),
    ).toEqual(
      [
        {
          event: 'tool',
          data: { phase: 'call', name: 'mcp__ks-scmms-ops__node-cmd-exec', callId },
        },
      ],
    );
    const message = createToolResultMessage(
      { callId, isError: false, content: [{ type: 'text', text: 'solution_id: abc-123' }] },
    );
    expect(stream.event(event('tool/result', { turn: 1, step: 1, message }))).toEqual(
      [
        {
          event: 'tool',
          data: {
            phase: 'result',
            name: 'mcp__ks-scmms-ops__node-cmd-exec',
            callId,
            isError: false,
          },
        },
        { event: 'solution', data: { pushed: true, id: 'abc-123', actions: 1, source: 'mcp' } },
      ],
    );
    expect(stream.event(event('tool/result', { turn: 1, step: 1, message }))).toEqual([]);
    stream.event(
      event(
        'tool/call',
        { turn: 1, step: 2, callId, name: 'mcp__ks-scmms-ops__node-cmd-exec', arguments: '{}' },
      ),
    );
    expect(
      stream.event(
        event(
          'tool/result',
          {
            turn: 1,
            step: 2,
            message: createToolResultMessage(
              {
                callId,
                isError: true,
                content: [{ type: 'text', text: 'solution_id: forbidden' }],
              },
            ),
          },
        ),
      ),
    ).toHaveLength(
      1,
    );
  },
);
it(
  'never reports cancellation, blocked execution or failure as success',
  () => {
    for (const reason of [
      { kind: 'aborted', reason: { kind: 'user' } },
      { kind: 'blocked' },
      { kind: 'error', error: { code: 'UNKNOWN', message: 'denied' } },
    ] as const) {
      const stream = new NativeTurnStream(1);
      const frames = stream.event(event('turn/end', { turn: 1, reason }));
      expect(frames.map(frame => frame.event)).toEqual(
        [reason.kind === 'aborted' ? 'status' : 'error'],
      );
      expect(stream.done).toBe(true);
    }
  },
);
it(
  'ignores unrelated turns and attempts',
  () => {
    const stream = new NativeTurnStream(1);
    expect(stream.event(event('turn/end', { turn: 2, reason: { kind: 'completed' } })))
      .toEqual(
        [],
      );
    expect(stream.done).toBe(false);
    const attemptId = LlmAttemptId('foreign');
    stream.assistant({ type: 'start', attemptId, revision: 1, turn: 2, step: 1 });
    expect(
      stream.assistant(
        {
          type: 'chunk',
          attemptId,
          revision: 1,
          index: 0,
          time: 1,
          chunk: { type: 'text-delta', index: 0, text: 'foreign' },
        },
      ),
    ).toEqual(
      [],
    );
  },
);
it(
  'rejects stale revisions and gaps without preventing the next valid chunk',
  () => {
    const stream = new NativeTurnStream(1);
    const attemptId = LlmAttemptId('ordered');
    stream.assistant({ type: 'start', attemptId, revision: 10, turn: 1, step: 1 });
    const chunk = {
      type: 'chunk' as const,
      attemptId,
      revision: 11,
      index: 0,
      time: 1,
      chunk: { type: 'text-delta' as const, index: 0, text: 'accepted' },
    };
    expect(stream.assistant({ ...chunk, revision: 10 })).toEqual([]);
    expect(stream.assistant({ ...chunk, index: 1 })).toEqual([]);
    expect(stream.assistant(chunk)).toHaveLength(1);
    stream.assistant(
      { type: 'end', attemptId, revision: 12, index: 1, outcome: { kind: 'abandoned' } },
    );
    expect(stream.assistant({ ...chunk, revision: 13, index: 1 })).toEqual([]);
  },
);
