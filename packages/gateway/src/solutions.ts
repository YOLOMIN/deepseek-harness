/** One machine-actionable command extracted from the plan's exec_actions block. */
interface ExecAction {
  readonly node: string
  readonly cmd: string
  readonly reason?: string
}

/**
 * Extract the exec_actions JSON block the Copilot persona appends to a plan.
 * Accepts a fenced ```json block holding either a bare action array or an
 * object with an `exec_actions` array; invalid entries are dropped, the list
 * is capped at 20, and a missing block yields an empty list (plan-only push).
 */
export function parseExecActions(text: string): ExecAction[] {
  // 围栏首行允许带 exec_actions 标记（persona 规约的 ```json exec_actions 形式）
  const blocks = text.matchAll(/```[^\n]*\n([\s\S]*?)```/g);
  for (const match of blocks) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1] ?? '');
    } catch {
      continue;
    }
    let actions: unknown = parsed;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      actions = Reflect.get(parsed, 'exec_actions');
    }
    const list: unknown[] | undefined = Array.isArray(actions) ? actions : undefined;
    if (list === undefined) {
      continue;
    }
    return list.flatMap(function projectEntries(entry): ExecAction[] {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        return [];
      }
      const record = entry as { node?: unknown; cmd?: unknown; reason?: unknown };
      if (typeof record.node !== 'string' || record.node.trim() === '') {
        return [];
      }
      if (typeof record.cmd !== 'string' || record.cmd.trim() === '') {
        return [];
      }
      return [{
        node: record.node.trim(),
        cmd: record.cmd.trim(),
        ...(typeof record.reason === 'string' ? { reason: record.reason } : {}),
      }];
    }).slice(0, 20);
  }
  return [];
}

/** Only actionable fault-remediation plans enter the platform approval workflow. */
export function shouldPushSolution(text: string): boolean {
  return parseExecActions(text).length > 0;
}

/** Plan title: first markdown heading, else the question's first 40 chars. */
function titleOf(question: string, plan: string): string {
  const heading = /^#\s+(.+)$/m.exec(plan)?.[1]?.trim();
  if (heading !== undefined && heading !== '') {
    return heading.slice(0, 120);
  }
  return question.replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** Push an actionable completed plan under the initiating platform delegation. */
export async function pushSolution(
  options: {
    readonly platformOrigin: string
    readonly solutionsPath: string
    readonly serviceToken: string
    readonly externalUser?: string
    readonly timeoutMs: number
    readonly signal?: AbortSignal
  },
  input: { readonly sessionId: string; readonly message: string; readonly text: string },
): Promise<Record<string, unknown> | undefined> {
  if (options.serviceToken === '' || !shouldPushSolution(input.text)) {
    return undefined;
  }
  options.signal?.throwIfAborted();
  const payload = {
    title: titleOf(input.message, input.text), question: input.message, plan: input.text,
    tools: parseExecActions(input.text), source: 'dsh-copilot', sessionId: input.sessionId,
  };
  try {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    const response = await fetch(
      `${options.platformOrigin}${options.solutionsPath}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.serviceToken}`,
          ...(options.externalUser === undefined
            ? {}
            : { 'X-SCMMS-User': options.externalUser }),
        },
        body: JSON.stringify(payload),
        signal: options.signal === undefined
          ? timeout
          : AbortSignal.any([timeout, options.signal]),
      },
    );
    if (!response.ok) {
      return { pushed: false, reason: `平台返回 HTTP ${response.status}` };
    }
    const result = await response.json() as {
      status?: number
      data?: {
        id?: string
        page?: string
      }
    };
    if (result.status !== 0 || typeof result.data?.id !== 'string' || result.data.id === '') {
      return { pushed: false, reason: '平台拒绝接收方案' };
    }
    return {
      pushed: true,
      id: result.data.id,
      page: `${options.platformOrigin}${result.data.page
        ?? `/aiops/solutions?id=${result.data.id}`}`,
      actions: payload.tools.length,
    };
  } catch {
    return { pushed: false, reason: options.signal?.aborted ? '用户授权或诊断请求已取消' : '方案推送失败，请重试' };
  }
}
