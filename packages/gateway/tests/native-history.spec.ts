import { expect, it } from 'vitest';
import type { SessionWireEvent } from '@deepseek-ai/dsh-api-session-controller/types';
import { projectNativeHistory } from '../src/session-adapter/history-projection.ts';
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
    const replay = projectNativeHistory(
      's1',
      50,
      events,
      600,
      turn => turn === 1 ? { pushed: true, id: 'solution-1' } : undefined,
    );
    expect(replay.messages[1]?.solution).toEqual({ pushed: true, id: 'solution-1' });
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
  'replays all successful tool-created approvals even when the turn is canceled',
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
    expect(history.messages[0]?.solutions).toEqual([
      { pushed: true, id: 'approval-one', actions: 1, source: 'mcp' },
      { pushed: true, id: 'approval-two', actions: 1, source: 'mcp' },
    ]);
    expect(history.messages[0]?.solution?.id).toBe('approval-one');
    expect(history.messages[0]?.tools?.at(-1)).toEqual(
      { name: 'mcp__ks-scmms-ops__node-cmd-exec', done: false },
    );
    expect(history.messages[0]?.tools?.[0]?.done).toBe(true);
    const replay = projectNativeHistory(
      'session',
      50,
      events,
      600,
      () => ({ pushed: true, id: 'completion-copy' }),
    );
    expect(replay.messages[0]?.solutions).toEqual(history.messages[0]?.solutions);
    expect(projectNativeHistory('session', 50, events.slice(0, -1), 600).messages[0]?.solutions).toEqual(
      history.messages[0]?.solutions,
    );
  },
);
