import { expect, it } from 'vitest';
import type { SessionWireEvent } from '@deepseek-ai/dsh-api-session-controller/types';
import { projectNativeEvents, projectNativeHistory } from '../src/session-adapter/history-projection.ts';
it(
  'projects RPC input once and computes duration only for completed work',
  () => {
    const events: SessionWireEvent[] = [];
    const add = (
      type: string,
      time: number,
      data: SessionWireEvent['data'],
      surfaceOp?: 'append',
    ) => events.push(
      { type, seq: events.length, time, data, ...(surfaceOp ? { surfaceOp } : {}) },
    );
    const user = {
      id: 'u1',
      role: 'user',
      content: [{ type: 'text', text: 'diagnose node' }],
      source: { kind: 'user', rpcId: 'r1' },
    };
    add('agent/inbox/spliced', 100, { target: 'next-turn', start: 0, inserted: [user] });
    add('turn/start', 200, { turn: 1 });
    add(
      'agent/inbox/spliced',
      200,
      { target: 'next-turn', start: 0, removedCount: 1, inserted: [] },
    );
    add('user/message', 210, user, 'append');
    add('user/message', 220, { ...user, id: 'context', source: { kind: 'skill' } }, 'append');
    add(
      'assistant/message',
      300,
      { turn: 1, message: { content: [{ type: 'text', text: 'answer' }] } },
      'append',
    );
    add('turn/end', 500, { turn: 1, reason: { kind: 'completed' } });
    const result = projectNativeHistory('s1', 50, events, 600);
    expect(result.messages.map(message => message.text)).toEqual(['diagnose node', 'answer']);
    expect(projectNativeEvents(events)).toEqual([{ event: 'final', data: { text: 'answer' } }]);
    const replay = projectNativeHistory('s1', 50, events, 600);
    expect(replay).toEqual(result);
    expect(result).toMatchObject(
      {
        title: 'diagnose node',
        active: false,
        durationMs: 300,
        conclusion: 'answer',
        createdAt: 100,
      },
    );
    expect(projectNativeHistory('s1', 50, events.slice(0, -1), 600)).toMatchObject(
      { active: true, durationMs: 400 },
    );
    events[events.length - 1] = {
      ...events.at(-1)!,
      data: { turn: 1, reason: { kind: 'blocked' } },
    };
    expect(projectNativeHistory('s1', 50, events, 600).durationMs).toBeNull();
  },
);
it(
  'tracks tool completion without inventing a second approval store',
  () => {
    const events: SessionWireEvent[] = [];
    const add = (type: string, data: SessionWireEvent['data']) => events.push({ type, seq: events.length, time: events.length + 100, data });
    add('turn/start', { turn: 1 });
    const call = (callId: string, name = 'mcp__ks-scmms-ops__node-cmd-exec', turn = 1) => add('tool/call', { turn, step: 1, callId, name });
    const result = (toolCallId: string, id: string, isError = false, turn = 1) => add(
      'tool/result',
      {
        turn,
        step: 1,
        message: {
          toolCallId,
          isError,
          content: [
            {
              type: 'text',
              text: `solution_id: ${id}`,
            },
          ],
        },
      },
    );
    result('unpaired', 'not-owned');
    call('first');
    result('first', 'approval-one');
    call('second');
    result('second', 'approval-two');
    call('duplicate');
    result('duplicate', 'approval-one');
    call('failed');
    result('failed', 'not-created', true);
    call('readonly', 'mcp__ks-scmms-ops__node-list');
    result('readonly', 'not-remediation');
    call('foreign', undefined, 2);
    result('foreign', 'foreign-approval', false, 2);
    call('unfinished');
    add('turn/end', { turn: 1, reason: { kind: 'aborted' } });
    const history = projectNativeHistory('session', 50, events, 600);
    expect(history.messages).toHaveLength(1);
    expect(history.messages[0]?.tools?.at(-1)).toEqual(
      { name: 'mcp__ks-scmms-ops__node-cmd-exec', done: false },
    );
    expect(history.messages[0]?.tools?.[0]?.done).toBe(true);
    const replay = projectNativeHistory('session', 50, events, 600);
    expect(replay).toEqual(history);
    expect(projectNativeHistory('session', 50, events.slice(0, -1), 600).messages[0]?.tools)
      .toEqual(history.messages[0]?.tools);
  },
);


it('uses the latest durable session title before the first prompt fallback', () => {
  const events: SessionWireEvent[] = [
    {
      type: 'agent/inbox/spliced', seq: 0, time: 100,
      data: {
        target: 'next-turn', start: 0,
        inserted: [{
          id: 'u1', content: [{ type: 'text', text: 'original prompt' }],
          source: { kind: 'user', rpcId: 'r1' },
        }],
      },
    },
    {
      type: 'session/title', seq: 1, time: 200,
      data: { title: 'Fallback title', source: { kind: 'fallback' }, messageSeqs: [] },
    },
    {
      type: 'session/title', seq: 2, time: 300,
      data: { title: 'Generated title', source: { kind: 'provider' }, messageSeqs: [] },
    },
  ];
  expect(projectNativeHistory('s1', 50, events).title).toBe('Generated title');
});
