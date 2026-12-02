# AIOps

English | [中文](aiops.zh.md)

## Summary

The AIOps subsystem provides operations-agent management, diagnostic logs and memories, MCP integration, skill management, and RAG knowledge retrieval. This page is generated from the controller contracts in `packages/aiops`.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxaiopsagentcontroller--aiopsagentcontroller"></a>

### `ctx.aiopsAgentController` — `AiopsAgentController`

Host owner of the `aiopsAgents` namespace. Preset registration happens here (not in the browser): create/update/destroy persist the registry file first, then register or retire the preset against `agentPresets`.

```ts cordis-catalog
/**
 * Registry-driven roster with per-preset session statistics and registration diagnostics.
 * @returns every console-managed agent in registry order.
 */
@Remote('list') async remoteList(): Promise<{ agents: AiopsAgentRow[] }>

/**
 * Persist and register one console-created agent.
 * @param input - create fields; the id is generated.
 * @returns the new roster row.
 */
@Remote('create') async remoteCreate(input: AiopsAgentCreateInput): Promise<{ agent: AiopsAgentRow }>

/**
 * Apply one configuration edit and re-register the agent's preset.
 * @param input - id plus the fields to change.
 * @returns the updated roster row.
 */
@Remote('update') async remoteUpdate(input: AiopsAgentUpdateInput): Promise<{ agent: AiopsAgentRow }>

/**
 * Retire one console-created agent: unregister its preset and drop the definition.
 * The wire name avoids `remove`, which collides with the namespace service prototype.
 * @param input - the registry id to remove.
 * @returns removal confirmation.
 */
@Remote('destroy') async remoteDestroy(input: { readonly id: string }): Promise<{ removed: true }>

/**
 * Ids of registry-managed (console) agents, for sibling integrations such as the log projection.
 * @returns every stored agent id in registry order.
 */
async managedPresetIds(): Promise<string[]>
```

Source: [`packages/aiops/agent-controller/src/index.ts`](../../packages/aiops/agent-controller/src/index.ts)

<a id="ctxaiopslogcontroller--aiopslogcontroller"></a>

### `ctx.aiopsLogController` — `AiopsLogController`

Host owner of the `aiopsLogs` namespace. Reads are computed from the durable session logs on every query — no shadow store to drift; the console's "详情" opens the owning session's trace rather than a second log copy.

```ts cordis-catalog
/**
 * Query agent activity rows of the console-managed agents and inner delegation targets.
 * @param input - keyword/category/time filters plus paging.
 * @returns the filtered page with its pre-paging total.
 */
@Remote('query') async query(input: AiopsLogQuery): Promise<AiopsLogPage>

/**
 * Read one row's full committed event payload for the in-place detail view and per-row export.
 * @param input - owning session id and event seq.
 * @returns the projected row beside the raw event data.
 */
@Remote('detail') async detail(input: { readonly sessionId: string; readonly seq: number }): Promise<AiopsLogDetail>
```

Source: [`packages/aiops/log-controller/src/index.ts`](../../packages/aiops/log-controller/src/index.ts)

<a id="ctxaiopsmcpcontroller--aiopsmcpcontroller"></a>

### `ctx.aiopsMcpController` — `AiopsMcpController`

Host owner of the `aiopsMcp` namespace. Registry reads hit `/v0/servers` on every query and page locally (the surface reports no total); connection state lives in memory and resets to disconnected on restart.

```ts cordis-catalog
/**
 * Query registry servers merged with live connection state.
 * @param input - keyword filter plus paging.
 * @returns the filtered page with the connected count.
 */
@Remote('list') async list(input: AiopsMcpQuery): Promise<AiopsMcpServerPage>

/**
 * Read one server's detail for the console dialog; the tool list reflects
 * the last live handshake when connected.
 * @param input - server name.
 * @returns the row beside the known tools.
 */
@Remote('detail') async detail(input: { readonly name: string }): Promise<AiopsMcpServerDetail>

/**
 * Connect one registry server: handshake the endpoint (initialize +
 * tools/list) with the configured bearer token, then mount an mcp-client
 * plugin so its tools become callable by agents.
 * @param input - server name.
 * @returns confirmation with the observed tool count.
 */
@Remote('connect') async connect(input: { readonly name: string }): Promise<{ readonly connected: true; readonly toolCount: number }>

/**
 * Disconnect one server: dispose its mcp-client mount; the registry entry stays.
 * @param input - server name.
 * @returns confirmation of the disconnect.
 */
@Remote('disconnect') async disconnect(input: { readonly name: string }): Promise<{ readonly disconnected: true }>

/**
 * Register one MCP server into the Nacos registry: handshake the endpoint to
 * discover its tools, then write server/endpoint/tool specifications through
 * the console admin API.
 * @param input - name, description, endpoint URL, optional version.
 * @returns confirmation with the discovered tool count.
 */
@Remote('register') async register(input: AiopsMcpRegisterInput): Promise<{ readonly registered: true; readonly toolCount: number }>

/**
 * Unregister one MCP server from the Nacos registry; a live connection here
 * is disposed first. The local tools disappear with the registry entry.
 * @param input - server name.
 * @returns confirmation of the removal.
 */
@Remote('unregister') async unregister(input: { readonly name: string }): Promise<{ readonly unregistered: true }>

/**
 * Read the settings the console shows and the operations use.
 * @returns the effective registry connection, token presence, and the switch.
 */
@Remote('getSettings') async getSettings(): Promise<AiopsMcpSettings>

/**
 * Verify unsaved settings through the registry, a fresh console login, and
 * initialize/tools-list handshakes of every registered endpoint. No client
 * is mounted or disconnected, no token cache is changed, and nothing is persisted.
 * @param input - complete registry, endpoint-token, and console settings to test.
 * @returns the server count, total observed tool count, and a credential-free summary.
 */
@Remote('testSettings') async testSettings(input: AiopsMcpSettings): Promise<AiopsMcpConnectionTest>

/**
 * Persist the settings override; later operations read it. Switching
 * invocation off disconnects every live server immediately.
 * @param input - full settings (every field required).
 * @returns the persisted settings.
 */
@Remote('saveSettings') async saveSettings(input: AiopsMcpSettings): Promise<AiopsMcpSettings>
```

Source: [`packages/aiops/mcp-controller/src/index.ts`](../../packages/aiops/mcp-controller/src/index.ts)

<a id="ctxaiopsmemorycontroller--aiopsmemorycontroller"></a>

### `ctx.aiopsMemoryController` — `AiopsMemoryController`

Host owner of the `aiopsMemory` namespace and the on-demand recall used by the `memory_recall` tool. The store owns every memory row (short = agent-recorded, long = promoted) plus the recall configuration.

```ts cordis-catalog
/**
 * Recall long-term memories for the `memory_recall` tool: latest promoted
 * first, optionally keyword-filtered, capped by the persisted Top-N.
 * @param query - optional case-insensitive keyword matched against summary and text.
 * @returns whether recall is enabled, and the matched memories.
 */
async recall(query?: string): Promise<{ readonly enabled: boolean; readonly memories: readonly StoredMemory[] }>

/**
 * Record one short-term memory from the `memory_record` tool. The display
 * name is resolved at record time so rows survive later preset renames.
 * @param input - conclusion text and its recording context.
 * @returns the minted memory identity.
 */
async record(input: MemoryRecordInput): Promise<{ readonly id: string }>

/**
 * Query memory rows of the console-managed agents and inner delegation targets.
 * @param input - keyword/tier/time filters plus paging.
 * @returns the filtered page with tier counts before filtering.
 */
@Remote('list') async list(input: AiopsMemoryQuery): Promise<AiopsMemoryPage>

/**
 * Read one memory's full conclusion text for the in-place detail view.
 * @param input - memory identity.
 * @returns the row beside its full conclusion text.
 */
@Remote('detail') async detail(input: { readonly id: string }): Promise<AiopsMemoryDetail>

/**
 * Promote one short-term memory into the durable long-term tier.
 * @param input - memory identity.
 * @returns confirmation of the promotion.
 */
@Remote('promote') async promote(input: { readonly id: string }): Promise<{ readonly promoted: true }>

/**
 * Forget one memory from whichever tier holds it.
 * @param input - memory identity.
 * @returns confirmation of the removal.
 */
@Remote('forget') async forget(input: { readonly id: string }): Promise<{ readonly forgotten: true }>

/**
 * Read the recall configuration consumed by the `memory_recall` tool.
 * @returns the persisted recall configuration.
 */
@Remote('getRecallConfig') async getRecallConfig(): Promise<AiopsRecallConfig>

/**
 * Update the recall configuration; the `memory_recall` tool reads it live on the next call.
 * @param input - partial update; absent members keep their values.
 * @returns the persisted configuration.
 */
@Remote('saveRecallConfig') async saveRecallConfig(input: AiopsRecallConfigInput): Promise<AiopsRecallConfig>
```

Source: [`packages/aiops/memory-controller/src/index.ts`](../../packages/aiops/memory-controller/src/index.ts)

<a id="ctxaiopsragcontroller--aiopsragcontroller"></a>

### `ctx.aiopsRagController` — `AiopsRagController`

Host owner of the `aiopsRag` namespace. Every method resolves the platform token (logging in on demand, once retried after an authentication failure) and maps platform envelopes into wire rows.

```ts cordis-catalog
/**
 * List knowledge bases with a local keyword filter and paging; the
 * platform's list-all endpoint is unpaged, so the full list is fetched and
 * sliced locally (the same shape as the memory controller).
 * @param input - keyword filter plus paging.
 * @returns the filtered page of knowledge-base rows.
 */
@Remote('listBases') async listBases(input: AiopsRagBaseQuery): Promise<AiopsRagBasePage>

/**
 * Create one knowledge base in the platform's `general` category.
 * @param input - name, optional description, and the embedding-model identity pair.
 * @returns the newly created knowledge-base identifier.
 */
@Remote('createBase') async createBase(input: AiopsRagBaseCreateInput): Promise<{ readonly id: string }>

/**
 * Delete knowledge bases by id batch.
 * @param input - the id list (1-200 entries).
 */
@Remote('deleteBase') async deleteBase(input: { readonly ids: readonly string[] }): Promise<void>

/**
 * Page documents of one knowledge base.
 * @param input - knowledge-base id, optional name filter, plus paging.
 * @returns the platform page mapped to document rows.
 */
@Remote('pageDocuments') async pageDocuments(input: AiopsRagDocumentQuery): Promise<AiopsRagDocumentPage>

/**
 * Upload one document into a knowledge base (multipart form; content arrives
 * base64 over the wire and is rehydrated into a Blob here).
 * @param input - knowledge-base id, file name, and base64 content.
 */
@Remote('uploadDocument') async uploadDocument(input: AiopsRagUploadInput): Promise<void>

/**
 * Delete documents by id batch.
 * @param input - the document id list (1-200 entries).
 */
@Remote('deleteDocuments') async deleteDocuments(input: { readonly ids: readonly string[] }): Promise<void>

/**
 * Page chunks of one document, optionally content-filtered by the platform.
 * @param input - knowledge-base and document id, optional content filter, plus paging.
 * @returns the platform page mapped to chunk rows.
 */
@Remote('pageChunks') async pageChunks(input: AiopsRagChunkQuery): Promise<AiopsRagChunkPage>

/**
 * Run one retrieval test over the selected knowledge bases. Hybrid mode is
 * tried first; when the platform's vector side yields nothing (embedding
 * collection not warmed), the test retries once in keyword mode so the
 * console still demonstrates recall against the same corpus.
 * @param input - knowledge-base ids, query text, and an optional hit cap.
 * @returns the hit list with tolerant field mapping.
 */
@Remote('searchKb') async searchKb(input: AiopsRagSearchInput): Promise<readonly AiopsRagSearchHit[]>

/**
 * Report the connected platform's display label and API origin for the console header.
 * @returns the configured label and origin.
 */
@Remote('getPlatformInfo') async getPlatformInfo(): Promise<{ readonly label: string; readonly apiOrigin: string }>

/**
 * Update a knowledge base's name/description.
 * @param input - base id plus the new name and optional description.
 */
@Remote('updateBase') async updateBase(input: AiopsRagBaseUpdateInput): Promise<void>

/**
 * Update one chunk's content (and optionally title).
 * @param input - chunk id, new content, optional new title.
 */
@Remote('updateChunk') async updateChunk(input: AiopsRagChunkUpdateInput): Promise<void>

/**
 * Read the effective settings: console-saved override file wins over the plugin Config.
 * @returns the merged recall + platform-connection settings.
 */
@Remote('getSettings') async getSettings(): Promise<AiopsRagSettings>

/**
 * Persist one settings patch; connection-field changes drop the cached
 * platform token so the next call re-logs in against the new endpoint.
 * @param input - the fields to change.
 * @returns the saved effective settings.
 */
@Remote('saveSettings') async saveSettings(input: Partial<AiopsRagSettings>): Promise<AiopsRagSettings>

/**
 * Verify unsaved platform settings with a fresh login and knowledge-base list.
 * The isolated token never replaces the cached session and no settings are persisted.
 * @param input - connection fields to override; omitted fields use the effective settings.
 * @returns the platform label, accessible base count, and a credential-free summary.
 */
@Remote('testSettings') async testSettings(input: Partial<AiopsRagSettings>): Promise<AiopsRagConnectionTest>

/**
 * Host-side recall for the knowledge_search tool: search every knowledge
 * base with the recall switch honored. Not a wire method.
 * @param query - the search text.
 * @param topK - hit cap.
 * @returns hits with the switch state; disabled yields an empty list.
 */
async recallKnowledge(query: string, topK: number): Promise<{ readonly enabled: boolean; readonly hits: readonly AiopsRagSearchHit[] }>

/**
 * List embedding models selectable at knowledge-base creation.
 * @returns the platform's Embedding-typed models as id/name options.
 */
@Remote('listEmbeddingModels') async listEmbeddingModels(): Promise<readonly AiopsRagModelOption[]>
```

Source: [`packages/aiops/rag-controller/src/index.ts`](../../packages/aiops/rag-controller/src/index.ts)

<a id="ctxaiopsskillcontroller--aiopsskillcontroller"></a>

### `ctx.aiopsSkillController` — `AiopsSkillController`

Host owner of the `aiopsSkills` namespace. Registry reads hit the well-known index on every query unless discovery is switched off; install state is the union of the live skills root and the quarantine directory.

```ts cordis-catalog
/**
 * Query registry skills merged with local install state. With discovery
 * switched off the registry is never contacted and only local skills list.
 * @param input - keyword filter plus paging.
 * @returns the filtered page with the installed count.
 */
@Remote('list') async list(input: AiopsSkillQuery): Promise<AiopsSkillPage>

/**
 * Read one skill's detail for the console dialog: registry metadata merged
 * with local placement, falling back to local-only data when the registry
 * does not know the skill.
 * @param input - skill name.
 * @returns the row beside the declared file list and local directory.
 */
@Remote('detail') async detail(input: { readonly name: string }): Promise<AiopsSkillDetail>

/**
 * Install one registry skill: fetch its declared files from the well-known
 * surface (`{name}/{filePath}`) and write them into the live skills root —
 * or into quarantine while automatic invocation is switched off.
 * The wire name cannot be `install`/`remove`: RemoteNamespaceService owns
 * those prototype members and rejects conflicting method names at mount.
 * @param input - skill name.
 * @returns confirmation with the installed directory.
 */
@Remote('installSkill') async installSkill(input: { readonly name: string }): Promise<{ readonly installed: true; readonly path: string }>

/**
 * Uninstall one skill from the live root and quarantine; the registry entry stays.
 * @param input - skill name.
 * @returns confirmation of the removal.
 */
@Remote('uninstallSkill') async uninstallSkill(input: { readonly name: string }): Promise<{ readonly removed: true }>

/**
 * Read the settings the console shows and the queries use.
 * @returns the effective registry connection plus discovery/invocation switches.
 */
@Remote('getSettings') async getSettings(): Promise<AiopsSkillSettings>

/**
 * Verify an unsaved registry origin and namespace through the well-known index.
 * An empty index is a successful connection with no published skills.
 * @param input - registry origin and namespace to test without persisting them.
 * @returns the namespace, published skill count, tested index URL, and summary.
 */
@Remote('testSettings') async testSettings(input: AiopsSkillRegistryConfig): Promise<AiopsSkillConnectionTest>

/**
 * Persist the settings override beside the skills root; the next query reads
 * it. Flipping the invocation switch migrates every installed skill between
 * the live root and quarantine, so agents gain or lose them without a restart.
 * @param input - full settings (every field required).
 * @returns the persisted settings.
 */
@Remote('saveSettings') async saveSettings(input: AiopsSkillSettings): Promise<AiopsSkillSettings>
```

Source: [`packages/aiops/skill-controller/src/index.ts`](../../packages/aiops/skill-controller/src/index.ts)
<!-- END GENERATED cordis-surface -->
