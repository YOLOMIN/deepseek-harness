/** Resolve workspace labels from the server-side platform integration settings. */
import type { Context } from '@deepseek-ai/cordis';
import type {} from '@deepseek-ai/dsh-settings';
import type { Workspace } from '@deepseek-ai/dsh-workspace';

/** Platform identity matched against a trusted deployment endpoint. */
export interface IntegratedPlatform {
  readonly id: string
  readonly name: string
}

/**
 * Select the configured platform whose login endpoint belongs to this Gateway upstream.
 * @param value - platform list serialized by the platform integration settings.
 * @param origin - trusted upstream origin, never a caller-provided header.
 * @returns matching platform; rejects missing or ambiguous configuration.
 */
export function resolveIntegratedPlatform(value: string, origin: string): IntegratedPlatform {
  console.error('[platform-match] input value=', typeof value, String(value).slice(0, 200), 'origin=', origin);
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) {
    throw new Error('Platform integration list must be an array');
  }
  const expected = new URL(origin).origin;
  console.error('[platform-match] origin=', origin, 'json=', value.slice(0, 300));
  const matches: IntegratedPlatform[] = [];
  for (const item of parsed) {
    if (typeof item !== 'object' || item === null) {
      throw new Error('Invalid platform integration');
    }
    const id: unknown = Reflect.get(item, 'id');
    const name: unknown = Reflect.get(item, 'name');
    const loginUrl: unknown = Reflect.get(item, 'loginUrl');
    if (typeof id !== 'string' || id.trim() === '' || typeof name !== 'string'
      || name.trim() === ''
      || typeof loginUrl !== 'string') {
      throw new Error('Platform id, name and login URL are required');
    }
    if (new URL(loginUrl).origin === expected) {
      matches.push({ id, name: name.trim() });
    }
  }
  if (matches.length !== 1 || matches[0] === undefined) {
    throw new Error(`Gateway upstream must match exactly one configured platform: origin=${origin}, input=${String(value).slice(0, 200)}, matches=${matches.length}`);
  }
  return matches[0];
}

/**
 * Read the same persisted settings used by the platform integration editor.
 * @param ctx - Host context with configuration settings.
 * @param origin - trusted upstream origin assigned to this Gateway.
 * @returns platform metadata, or undefined when no settings provider is composed.
 */
export function configuredPlatform(ctx: Context, origin: string): IntegratedPlatform | undefined {
  const settings = ctx.get('settings');
  if (settings === undefined) {
    return undefined;
  }
  for (const descriptor of settings.describe()) {
    const value = descriptor.value;
    if (typeof value !== 'object' || value === null) {
      continue;
    }
    const json: unknown = Reflect.get(value, 'operationsPlatformsJson');
    if (typeof json === 'string') {
      return resolveIntegratedPlatform(json, origin);
    }
  }
  return undefined;
}

/** Lazily prepare one platform workspace while coalescing concurrent admissions. */
export class PlatformWorkspaceLifecycle {
  private preparation: Promise<Workspace> | undefined;
  private currentWorkspace: Workspace | undefined;
  /** @param prepare - idempotent registration and configured-title synchronization. */
  constructor(private readonly prepare: () => Promise<Workspace>) { }
  /** Last successfully registered workspace, absent before authenticated admission. */
  get current(): Workspace | undefined {
    return this.currentWorkspace;
  }

  /** @returns the prepared workspace; failed admissions remain retryable. */
  async ensure(): Promise<Workspace> {
    if (this.preparation !== undefined) {
      return this.preparation;
    }
    this.preparation = this.prepare();
    try {
      const workspace = await this.preparation;
      this.currentWorkspace = workspace;
      return workspace;
    } finally {
      this.preparation = undefined;
    }
  }
}
