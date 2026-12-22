import type {} from '@deepseek-ai/dsh-api-gateway';
import { randomUUID } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol';
import type { SessionCreateValue } from '@deepseek-ai/dsh-api-session-controller/types';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types';
import type { NativeSessionOwnership } from '@deepseek-ai/dsh-aiops-agent-controller/diagnosis';
import type { SseEvent } from './sse-event.ts';
import { observeNativePrompt } from './prompt-observer.ts';
import { observeNativeTitle } from './title-observer.ts';

/** Admit platform diagnosis through the same authorized Gateway as native Web prompts. */
export async function runNativeChat(
  ctx: Context,
  options: {
    readonly peer: PeerScope
    readonly workspaceId: WorkspaceId
    readonly owners: NativeSessionOwnership
    readonly message: string
    readonly sessionId?: SessionId
    readonly signal: AbortSignal
    readonly titleFallbackTimeoutMs: number
    readonly send: (frame: SseEvent) => void
    readonly completion?: (
      sessionId: string,
      requestId: string,
    ) => Promise<Record<string, unknown> | undefined>
  },
): Promise<void> {
  const { peer, signal, send } = options;

  function isAborted(): boolean { return signal.aborted; }
  if (peer.principal.kind !== 'platform-user') {
    throw new Error('Platform identity required');
  }
  signal.throwIfAborted();
  let id = options.sessionId;
  if (id === undefined) {
    const created = await ctx.typertGateway.invoke(
      {
        peer,
        namespace: 'session',
        method: 'create',
        args: { request: { workspaceId: options.workspaceId } },
      },
    ) as SessionCreateValue;
    id = created.sessionId;
  }
  if (!options.owners.owns(id, peer.principal.uid)) {
    throw new Error('Native diagnosis is not owned by this platform user');
  }
  signal.throwIfAborted();
  const requestId = randomUUID();
  const progress: { completedText?: string; toolPushed: boolean } = { toolPushed: false };
  const titles = observeNativeTitle(
    ctx, id, options.message, options.titleFallbackTimeoutMs, send,
  );
  const observation = observeNativePrompt(
    ctx, id, requestId, function publishDiagnosisFrame(frame) {
      if (frame.event === 'final' && typeof frame.data.text === 'string') {
        progress.completedText = frame.data.text;
      }
      if (frame.event === 'solution' && frame.data.pushed === true) {
        progress.toolPushed = true;
      }
      send(frame);
    });

  function abort(): void {
    titles.dispose();
    observation.cancel();
  }
  signal.addEventListener('abort', abort, { once: true });
  try {
    send({ event: 'session', data: { sessionId: id } });
    await ctx.typertGateway.invoke(
      {
        peer,
        namespace: 'session',
        method: 'prompt',
        args: {
          request: {
            sessionId: id,
            requestId,
            mode: 'queue',
            content: [{ type: 'text', text: options.message }],
          },
        },
      },
    );
    if (signal.aborted) {
      observation.cancel();
    }
    await observation.done;
    if (progress.completedText !== undefined && !progress.toolPushed && !isAborted()
      && options.completion !== undefined) {
      let solution: Record<string, unknown> | undefined;
      try {
        solution = await options.completion(id, requestId);
      } catch {
        solution = { pushed: false, reason: '方案推送失败，请重试' };
      }
      if (solution !== undefined && !isAborted()) {
        send({ event: 'solution', data: solution });
      }
    }
    if (!isAborted()) {
      await titles.finish();
    }
  } finally {
    signal.removeEventListener('abort', abort);
    titles.dispose();
    observation.dispose();
  }
}
