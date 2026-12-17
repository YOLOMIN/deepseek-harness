/** Runtime platform connection used by Gateway authentication and execution. */
export interface PlatformConnection {
  readonly id: string
  readonly name: string
  readonly origin: string
  readonly mcpToken: string
  readonly inboundTokens: readonly string[]
  readonly workspaceName: string
  readonly accounts: readonly string[]
  readonly agentPresets: readonly string[]
  readonly managementUser: string
  readonly enabled: boolean
}

type PlatformConnectionInput = Omit<PlatformConnection, 'enabled' | 'managementUser'> & {
  readonly enabled?: boolean
  readonly managementUser?: string
};

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function text(value: unknown, field: string, fallback?: string): string {
  if (value === undefined && fallback !== undefined) {return fallback;}
  if (typeof value !== 'string' || value.trim() === '') {throw new Error(`Platform ${field} is required`);}
  return value.trim();
}

function strings(value: unknown, field: string): readonly string[] {
  if (value === undefined) {return [];}
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || item.trim() === '')) {
    throw new Error(`Platform ${field} must be a string array`);
  }
  return value.map(item => item.trim());
}

function connectionOf(value: unknown, initial: PlatformConnection): PlatformConnection {
  const item = recordOf(value);
  if (item === undefined) {throw new Error('Platform connection must be an object');}
  const id = text(item.id, 'id');
  const name = text(item.name, 'name');
  const explicitInbound = typeof item.inboundToken === 'string'
    ? item.inboundToken.trim() !== ''
    : Array.isArray(item.inboundTokens) && item.inboundTokens.length > 0;
  let inboundTokens: readonly string[] = id === initial.id ? initial.inboundTokens : [];
  if (explicitInbound) {
    inboundTokens = [...strings(item.inboundTokens, 'inboundTokens')];
    if (item.inboundToken !== undefined) {
      inboundTokens = [...inboundTokens, text(item.inboundToken, 'inboundToken')];
    }
  }
  let mcpToken = '';
  if (typeof item.mcpToken === 'string') {mcpToken = item.mcpToken;}
  else if (typeof item.authToken === 'string') {mcpToken = item.authToken;}
  return {
    id,
    name,
    origin: new URL(text(item.origin ?? item.loginUrl, 'origin')).origin,
    mcpToken,
    inboundTokens: [...new Set(inboundTokens)],
    workspaceName: text(item.workspaceName, 'workspaceName', name),
    accounts: strings(item.accounts, 'accounts'),
    agentPresets: strings(item.agentPresets, 'agentPresets'),
    managementUser: typeof item.managementUser === 'string' && item.managementUser.trim() !== ''
      ? item.managementUser.trim() : initial.managementUser,
    enabled: item.enabled !== false,
  };
}

/** Mutable runtime registry; replacing platform settings never requires a process restart. */
export class PlatformConnectionRegistry {
  private connections = new Map<string, PlatformConnection>();
  private tokenIndex = new Map<string, PlatformConnection>();
  private defaultId: string;

  constructor(private readonly initial: PlatformConnectionInput) {
    this.defaultId = initial.id;
    this.connections.set(initial.id, {
      ...initial, managementUser: initial.managementUser ?? '', enabled: initial.enabled !== false,
    });
    this.rebuildTokens();
  }

  /** Default connection used by existing browser and local-account flows. */
  get default(): PlatformConnection {
    return this.get(this.defaultId);
  }

  /** Read one configured platform. */
  get(id: string): PlatformConnection {
    const connection = this.connections.get(id);
    if (connection === undefined) {throw new Error('Platform connection is not configured');}
    return connection;
  }

  /** Resolve a Bearer credential to an enabled platform without exposing the credential. */
  forAuthorization(authorization: unknown): PlatformConnection | undefined {
    if (typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {return undefined;}
    const token = authorization.slice(7);
    const connection = this.tokenIndex.get(token);
    return connection?.enabled === true ? connection : undefined;
  }

  /** Atomically replace all platform settings and select the current default. */
  configure(value: unknown, defaultId?: string): void {
    if (!Array.isArray(value) || value.length === 0) {throw new Error('Platform connection list must not be empty');}
    const connections = new Map<string, PlatformConnection>();
    const tokens = new Map<string, PlatformConnection>();
    for (const entry of value) {
      const connection = connectionOf(entry, {
        ...this.initial, managementUser: this.initial.managementUser ?? '', enabled: this.initial.enabled !== false,
      });
      if (connections.has(connection.id)) {throw new Error('Platform id must be unique');}
      for (const token of connection.inboundTokens) {
        if (token === '') {throw new Error('Platform inbound token must not be empty');}
        if (tokens.has(token)) {throw new Error('Platform inbound token must be unique');}
        tokens.set(token, connection);
      }
      connections.set(connection.id, connection);
    }
    this.connections = connections;
    this.tokenIndex = tokens;
    this.defaultId = defaultId !== undefined && connections.has(defaultId)
      ? defaultId
      : connections.keys().next().value ?? this.initial.id;
  }

  private rebuildTokens(): void {
    this.tokenIndex = new Map<string, PlatformConnection>();
    for (const connection of this.connections.values()) {
      for (const token of connection.inboundTokens) {this.tokenIndex.set(token, connection);}
    }
  }
}
