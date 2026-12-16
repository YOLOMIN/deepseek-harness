export type ApprovalStatus = 'pending' | 'executing' | 'done' | 'failed' | 'rejected' | 'cancelled';

export interface ApprovalProjection {
  readonly id: string
  readonly sessionId: string
  readonly toolName: string
  readonly reason?: string
  readonly status: ApprovalStatus
  readonly createdAt: number
  readonly updatedAt: number
  readonly call?: { readonly name: string; readonly arguments: unknown }
  readonly decision?: { readonly outcome: string; readonly time: number }
  readonly result?: Record<string, unknown>
}

interface ApprovalEvent {
  readonly type: string
  readonly time: number
  readonly data: unknown
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function parseArguments(value: unknown): unknown {
  if (typeof value !== 'string') {return value;}
  try { return JSON.parse(value); } catch { return value; }
}

function statusOf(row: ApprovalProjection): ApprovalStatus {
  if (row.decision?.outcome === 'allowed-once') {
    if (row.result === undefined) {return 'executing';}
    return row.result.isError === true ? 'failed' : 'done';
  }
  if (row.decision?.outcome === 'rejected') {return 'rejected';}
  if (row.decision !== undefined) {return 'cancelled';}
  return 'pending';
}

/** Project native approval and tool events without a second solution store. */
export function projectApprovalEvents(
  sessionId: string,
  events: readonly ApprovalEvent[],
): ApprovalProjection[] {
  const rows = new Map<string, ApprovalProjection & { status: ApprovalStatus }>();
  const requests = new Map<string, string>();
  const calls = new Map<string, { name: string; arguments: unknown; time: number }>();
  for (const event of events) {
    const data = record(event.data);
    if (event.type === 'tool/call') {
      const callId = data.callId;
      if (typeof callId !== 'string') {continue;}
      calls.set(callId, {
        name: typeof data.name === 'string' ? data.name : '',
        arguments: parseArguments(data.arguments),
        time: event.time,
      });
      continue;
    }
    if (event.type === 'approval/asked') {
      const id = data.id;
      const callId = data.callId;
      if (typeof id !== 'string' || typeof callId !== 'string' || typeof data.toolName !== 'string') {continue;}
      requests.set(id, callId);
      const current = rows.get(callId);
      const call = calls.get(callId);
      rows.set(callId, {
        id: callId,
        sessionId,
        toolName: data.toolName,
        ...(typeof data.reason === 'string' ? { reason: data.reason } : {}),
        status: 'pending',
        createdAt: Math.min(current?.createdAt ?? event.time, call?.time ?? event.time),
        updatedAt: event.time,
        ...(call === undefined
          ? {}
          : { call: { name: call.name || data.toolName, arguments: call.arguments } }),
      });
      continue;
    }
    if (event.type === 'approval/decided') {
      const id = data.id;
      const outcome = data.outcome;
      if (typeof id !== 'string' || typeof outcome !== 'string') {continue;}
      const callId = requests.get(id);
      if (callId === undefined) {continue;}
      const current = rows.get(callId);
      if (current === undefined) {continue;}
      const decision = { outcome, time: event.time };
      rows.set(callId, {
        ...current,
        decision,
        status: statusOf({ ...current, decision }),
        updatedAt: event.time,
      });
      continue;
    }
    if (event.type !== 'tool/result') {continue;}
    const message = record(data.message);
    const source = record(message.source);
    const callId = source.callId;
    if (typeof callId !== 'string') {continue;}
    const current = rows.get(callId);
    if (current === undefined) {continue;}
    const result = {
      isError: message.isError === true,
      ...(message.content === undefined ? {} : { content: message.content }),
      ...(message.value === undefined ? {} : { value: message.value }),
    };
    rows.set(callId, {
      ...current,
      result,
      status: statusOf({ ...current, result }),
      updatedAt: event.time,
    });
  }
  return [...rows.values()].sort((left, right) => right.updatedAt - left.updatedAt);
}
