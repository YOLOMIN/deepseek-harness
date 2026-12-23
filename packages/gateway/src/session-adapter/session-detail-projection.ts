import type { SessionId } from '@deepseek-ai/dsh-session';
import type { SessionWireEvent, SessionWireHeader } from '@deepseek-ai/dsh-api-session-controller/types';

interface MessageBase {
  readonly time: number
  readonly seq: number
}

type NativeSessionMessage = MessageBase & (
  | { readonly role: 'user'; readonly text: string }
  | { readonly role: 'assistant'; readonly text: string; readonly thinking?: string }
  | {
    readonly role: 'tool_call'
    readonly name: string
    readonly arguments: string
    readonly callId: string
  }
  | {
    readonly role: 'tool_result'
    readonly callId: string
    readonly text: string
    readonly isError: boolean
  }
);

interface NativeSessionDetail {
  readonly status: 0
  readonly sessionId: SessionId
  readonly title: string
  readonly header: {
    readonly id: SessionId
    readonly cwd: string
    readonly origin: 'native' | 'subagent'
  }
  readonly live: true
  readonly resumable: boolean
  readonly messages: NativeSessionMessage[]
  readonly eventCount: number
  readonly continueHint: {
    readonly method: 'POST'
    readonly path: '/api/aiops/chat'
    readonly body: {
      readonly message: '<下一条用户输入>'
      readonly sessionId: SessionId
      readonly user: string
    }
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function contentText(value: unknown, kind: 'text' | 'reasoning'): string {
  return Array.isArray(value) ? value.flatMap(function projectEntries(block) {
    const item = record(block);
    return item.type === kind && typeof item.text === 'string' ? [item.text] : [];
  }).join('') : '';
}

/** Project the public native-session detail without exposing injected conversation context.
 * @param input - authorized Session header/events, continuation state, and verified plaintext user.
 * @returns the top-level platform history contract with live kept true for SCMMS compatibility.
 */
export function projectNativeSessionDetail(input: {
  readonly header: SessionWireHeader
  readonly events: readonly SessionWireEvent[]
  readonly resumable: boolean
  readonly user: string
}): NativeSessionDetail {
  const { header, events, resumable, user } = input;
  const messages: NativeSessionMessage[] = [];
  const seenUsers = new Set<string>();
  let durableTitle = '';

  function addUser(value: unknown, time: number, seq: number): void {
    const message = record(value);
    const source = record(message.source);
    if (source.kind !== 'user' || typeof source.rpcId !== 'string'
      || typeof message.id !== 'string' || seenUsers.has(message.id)) {
      return;
    }
    seenUsers.add(message.id);
    messages.push({
      role: 'user', text: contentText(message.content, 'text'), time, seq,
    });
  }

  for (const event of events) {
    const data = record(event.data);
    if (event.type === 'session/title' && typeof data.title === 'string'
      && data.title.trim() !== '') {
      durableTitle = data.title.trim();
    } else if (event.type === 'agent/inbox/spliced' && Array.isArray(data.inserted)) {
      for (const message of data.inserted) {
        addUser(message, event.time, event.seq);
      }
    } else if (event.type === 'user/message' && event.surfaceOp === 'append') {
      addUser(data, event.time, event.seq);
    } else if (event.type === 'assistant/message' && event.surfaceOp === 'append') {
      const content = record(data.message).content;
      const thinking = contentText(content, 'reasoning');
      messages.push({
        role: 'assistant',
        text: contentText(content, 'text'),
        ...(thinking === '' ? {} : { thinking }),
        time: event.time,
        seq: event.seq,
      });
    } else if (event.type === 'tool/call' && typeof data.name === 'string'
      && typeof data.arguments === 'string' && typeof data.callId === 'string') {
      messages.push({
        role: 'tool_call',
        name: data.name,
        arguments: data.arguments,
        callId: data.callId,
        time: event.time,
        seq: event.seq,
      });
    } else if (event.type === 'tool/result') {
      const message = record(data.message);
      if (typeof message.toolCallId !== 'string') {
        continue;
      }
      messages.push({
        role: 'tool_result',
        callId: message.toolCallId,
        text: Array.isArray(message.content) ? message.content.flatMap(function resultText(block) {
          const item = record(block);
          return item.type === 'text' && typeof item.text === 'string' ? [item.text] : [];
        }).join('\n') : '',
        isError: message.isError === true,
        time: event.time,
        seq: event.seq,
      });
    }
  }
  const firstUser = messages.find(message => message.role === 'user');
  return {
    status: 0,
    sessionId: header.id,
    title: durableTitle
      || firstUser?.text.replace(/\s+/gu, ' ').trim().slice(0, 80) || '新诊断',
    header: {
      id: header.id,
      cwd: header.cwd ?? '',
      origin: header.origin ?? 'native',
    },
    live: true,
    resumable,
    messages,
    eventCount: events.length,
    continueHint: {
      method: 'POST',
      path: '/api/aiops/chat',
      body: {
        message: '<下一条用户输入>',
        sessionId: header.id,
        user,
      },
    },
  };
}
