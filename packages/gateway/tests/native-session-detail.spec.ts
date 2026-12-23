import { SessionId } from '@deepseek-ai/dsh-session';
import type { SessionWireEvent, SessionWireHeader } from '@deepseek-ai/dsh-api-session-controller/types';
import { expect, it } from 'vitest';
import { projectNativeSessionDetail } from '../src/session-adapter/session-detail-projection.ts';

const header: SessionWireHeader = {
  version: 1,
  id: SessionId('session-detail'),
  createdAt: 50,
  cwd: '/work/diagnosis',
  isSeeded: false,
};

it('projects ordered public messages and the approved top-level response', () => {
  const user = {
    id: 'u1', role: 'user', content: [{ type: 'text', text: 'diagnose node' }],
    source: { kind: 'user', rpcId: 'r1' },
  };
  const events: SessionWireEvent[] = [
    { type: 'agent/inbox/spliced', seq: 1, time: 100, data: {
      target: 'next-turn', start: 0, inserted: [user],
    } },
    { type: 'turn/start', seq: 2, time: 200, data: { turn: 1 } },
    { type: 'user/message', seq: 3, time: 300, data: user, surfaceOp: 'append' },
    { type: 'user/message', seq: 4, time: 400, surfaceOp: 'append', data: {
      ...user, id: 'injected', source: { kind: 'skill' },
    } },
    { type: 'session/title', seq: 5, time: 500, data: {
      title: 'Generated title', source: { kind: 'provider' }, messageSeqs: [3],
    } },
    { type: 'assistant/message', seq: 6, time: 600, surfaceOp: 'append', data: {
      turn: 1,
      message: { content: [
        { type: 'reasoning', text: 'think first' },
        { type: 'text', text: 'answer' },
      ] },
    } },
    { type: 'tool/call', seq: 7, time: 700, data: {
      turn: 1, step: 1, callId: 'call-1', name: 'run_script', arguments: '{"id":9}',
    } },
    { type: 'tool/result', seq: 8, time: 800, data: {
      turn: 1, step: 1,
      message: { toolCallId: 'call-1', isError: false, content: [{ type: 'text', text: 'ok' }] },
    } },
    { type: 'turn/end', seq: 9, time: 900, data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  const result = projectNativeSessionDetail({
    header, events, resumable: true, user: 'sysadm',
  });
  expect(Object.keys(result)).toEqual([
    'status', 'sessionId', 'title', 'header', 'live', 'resumable', 'messages',
    'eventCount', 'continueHint',
  ]);
  expect(result).toMatchObject({
    status: 0,
    sessionId: 'session-detail',
    title: 'Generated title',
    header: { id: 'session-detail', cwd: '/work/diagnosis', origin: 'native' },
    live: true,
    resumable: true,
    eventCount: 9,
    continueHint: {
      method: 'POST', path: '/api/aiops/chat',
      body: { message: '<下一条用户输入>', sessionId: 'session-detail', user: 'sysadm' },
    },
  });
  expect(result.messages).toEqual([
    { role: 'user', text: 'diagnose node', time: 100, seq: 1 },
    { role: 'assistant', text: 'answer', thinking: 'think first', time: 600, seq: 6 },
    {
      role: 'tool_call', name: 'run_script', arguments: '{"id":9}', callId: 'call-1',
      time: 700, seq: 7,
    },
    { role: 'tool_result', callId: 'call-1', text: 'ok', isError: false, time: 800, seq: 8 },
  ]);
});

it('keeps subagent origin and returns an empty but continuable detail', () => {
  const result = projectNativeSessionDetail({
    header: { ...header, origin: 'subagent' }, events: [], resumable: false, user: 'secadm',
  });
  expect(result.header.origin).toBe('subagent');
  expect(result.live).toBe(true);
  expect(result.resumable).toBe(false);
  expect(result.messages).toEqual([]);
  expect(result.title).toBe('新诊断');
  expect(result.continueHint.body.user).toBe('secadm');
});
