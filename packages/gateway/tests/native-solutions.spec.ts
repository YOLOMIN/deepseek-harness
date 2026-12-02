import { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import { Session, SessionId } from '@deepseek-ai/dsh-session';
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types';
import { createUserMessage, createAssistantMessage } from '@deepseek-ai/dsh-llm';
import { expect, it, vi } from 'vitest';
import { NativeSolutions } from '../src/solution-integration/completion-forwarder.ts';
it(
  'owns one completion for browser and HTTP observers and never pushes blocked work',
  async () => {
    const ctx = new Context();
    const session = Session.create(SessionId('native-solution'));
    const agent = { id: session.id, session } as Agent;
    const push = vi.fn(async () => ({ pushed: true, id: 'solution-1' }));
    const persist = vi.fn(async () => { });
    const solutions = new NativeSolutions(push, persist);
    const delegation = { uid: 7, token: 'private-token', signal: new AbortController().signal };
    solutions.attach(ctx, agent, delegation);
    try {
      const message = createUserMessage(
        {
          content: [{ type: 'text', text: 'inspect node' }],
          source: { kind: 'user', rpcId: 'request-1' as SessionRequestId },
        },
      );
      ctx.emit('agent/inbox/claimed', { agent, message, turn: 1 });
      const answer = session.append(
        'assistant/message',
        {
          turn: 1,
          step: 1,
          message: createAssistantMessage(
            {
              content: [{ type: 'text', text: 'completed plan' }],
              source: { provider: 'probe', model: 'probe' },
            },
          ),
          stream: [],
        },
        { surfaceOp: 'append' },
      );
      ctx.emit('session/event', session, answer);
      const end = session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });
      ctx.emit('session/event', session, end);
      ctx.emit('session/event', session, end);
      expect(await solutions.result(agent.id, 'request-1')).toEqual(
        { pushed: true, id: 'solution-1' },
      );
      expect(push).toHaveBeenCalledTimes(1);
      expect(persist).toHaveBeenCalledWith(7, agent.id, 1, { pushed: true, id: 'solution-1' });
      expect(push).toHaveBeenCalledWith(
        delegation,
        { sessionId: agent.id, message: 'inspect node', text: 'completed plan' },
      );
      expect(await solutions.result(agent.id, 'foreign-request')).toBeUndefined();
      ctx.emit(
        'agent/inbox/claimed',
        {
          agent,
          message: createUserMessage(
            {
              content: [{ type: 'text', text: 'blocked' }],
              source: { kind: 'user', rpcId: 'request-2' as SessionRequestId },
            },
          ),
          turn: 2,
        },
      );
      ctx.emit(
        'session/event',
        session,
        session.append('turn/end', { turn: 2, reason: { kind: 'blocked' } }),
      );
      expect(await solutions.result(agent.id, 'request-2')).toBeUndefined();
      expect(push).toHaveBeenCalledTimes(1);
    } finally {
      await ctx.fiber.dispose();
    }
  },
);
it(
  'does not push a completed answer after delegation revocation',
  async () => {
    const ctx = new Context();
    const session = Session.create(SessionId('revoked-solution'));
    const agent = { id: session.id, session } as Agent;
    const push = vi.fn(async () => ({ pushed: true }));
    const controller = new AbortController();
    const solutions = new NativeSolutions(push);
    solutions.attach(ctx, agent, { uid: 7, token: 'private-token', signal: controller.signal });
    try {
      ctx.emit(
        'agent/inbox/claimed',
        {
          agent,
          message: createUserMessage(
            {
              content: [{ type: 'text', text: 'inspect' }],
              source: { kind: 'user', rpcId: 'revoked-request' as SessionRequestId },
            },
          ),
          turn: 1,
        },
      );
      controller.abort();
      ctx.emit(
        'session/event',
        session,
        session.append('turn/end', { turn: 1, reason: { kind: 'completed' } }),
      );
      expect(await solutions.result(agent.id, 'revoked-request')).toBeUndefined();
      expect(push).not.toHaveBeenCalled();
    } finally {
      await ctx.fiber.dispose();
    }
  },
);
