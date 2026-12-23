---
description: "Bearer-authenticated platform Gateway for diagnosis, history, approval forwarding, and health checks."
kind: "package-reference"
---

# @deepseek-ai/dsh-gateway

English | [中文](README.zh.md)

## Summary

HTTP integration boundary for external platforms. The Gateway authenticates service callers, assigns a non-owner user Peer, and dispatches diagnosis, history, statistics, permission answers, cancellation, and approval forwarding. Native diagnosis business rules belong to the agent controller; `src/browser-auth/`, `src/session-adapter/` and `src/approval-integration/` contain browser authentication, session protocol adaptation and native approval projection respectively. Management CRUD belongs to the individual AIOps controllers.

## Use this package

Mount on an isolated WebServer through a deployment patch. Configure `platformOrigin`, `gatewayAuthTokens`, workspace and history paths, and the upstream service credential. Keep credentials in deployment configuration, never in browser code or conversation records.

`GET /health` reports only Gateway process health, needs no authentication, and never contacts or exposes the upstream platform. Private routes require a platform-specific `Authorization: Bearer <gateway-token>` and a plaintext platform account in JSON or generic `user`. Only the legacy `permission` proxy may omit the account when its `requestId` identifies exactly one pending approval owner; Gateway deduplicates rotated credentials by native uid and revalidates that owner. Browser, approval API and legacy permission decisions share one settlement operation, and repeating the same decision is idempotent and never re-executes the tool. Gateway validates the account through the current platform MCP endpoint; upstream MCP enforces current user permissions.

Private routes under `/api/aiops/` are `chat`, `permission`, `cancel`, `sessions`, `overview`, `session`, and `mode`, plus `approvals`, `approvals/:id/approve`, `approvals/:id/reject`, and `approvals/:id/executions`. Chat emits SSE. `title` frames carry the native `sessionId` and the latest durable `session/title`. Provider and user titles publish immediately; after a titleless turn, Gateway waits up to `titleFallbackTimeoutMs` (default 15000 ms) before emitting a normalized first-prompt fallback. Identical titles are deduplicated, and closing the connection cancels the wait. History reads prefer the latest durable title and use the same prompt fallback when none exists. Native `approval/asked` events produce the platform's existing `permission` cards; `permission` answers and approval API decisions complete the same native request by tool `callId`. The platform must enforce the initiating user's permissions for MCP operations, using the forwarded service credential and subject.

All diagnoses use DSH native sessions. Creation is limited to the configured workspace; prompt, cancel, page, follow and projections require ownership. Gateway grants no owner rights. Historical ACP transcripts remain readable but cannot execute or resume; start a new native diagnosis to continue. Native approval history is projected from session events and ownership is persisted beside `historyPath`. Missing historical sessions are skipped during approval projection and history listing; other session read failures remain visible.

`gatewayUserIdleTimeoutMs` defaults to eight hours. Active HTTP requests, including SSE turns, retain the user pool. The idle timer starts only after all requests settle. Idle eviction and plugin disposal release user resources; unloading removes the authorization policy. This is resource retention, not a platform login renewal policy. Native execution revalidates the credential associated with the exact HTTP or browser Peer; another login sharing the same numeric user id cannot supply its credential.

When platform settings are composed, the Gateway resolves the caller through its platform-specific inbound token and uses that connection's workspace. Settings changes update the runtime registry in place, preserving workspace identity and history. Unknown, conflicting or disabled credentials are rejected; client-supplied names never select a platform.

## Model Experience

The native runtime contributes the operations persona. MCP capabilities come exclusively from MCP management and remain subject to its live execution guard and upstream user authorization.

### KV Cache effect

Gateway adds no prompt prefix. The operations runtime determines model-visible instructions and cache effects. Credentials travel in transport headers, not model context.

## Known Limitations and Deferred Work

- The old `/console` entry is replaced by backend-only `POST /api/aiops/browser-session`. The platform backend sends its Gateway Bearer credential and plaintext user account, receives a one-use `/platform-entry` URL, and opens that URL in the browser. The operations runtime owns HttpOnly browser sessions and `/platform-auth/*` on the primary Web listener. Browser code never receives a service token.
- Configure `browserTarget` to enable the browser bridge. Platform MCP validates the current account, login state and permissions using the connection's service credential and plaintext `user`. Build and fixture tests do not establish deployed compatibility.
- Native session deletion is not available. The execution mode is fixed by the server.
- Passing tests or health checks does not establish login, diagnosis, approval, execution-result, or fault-closure acceptance. Complete those scenarios before rollout.

## Source and delivery

Source lives in `packages/gateway`. Generated `lib`, dependencies, caches, staging trees, and offline archives are not source. The Gateway bundle includes its internal runtime; the offline dependency closure does not require a separate diagnosis-runtime package. Regenerate a source snapshot before building a new delivery; reusing an old workspace does not synchronize source changes.

## Platform configuration

Each Gateway process maintains a runtime registry of trusted platform connections. Every connection owns its origin, MCP and inbound credentials, workspace title, admitted accounts, Agent presets and management account. Saving settings updates only that connection without a restart. The management account defaults to `agentadm` and is reserved for startup restoration and background discovery. Explicit console operations resolve the current Remote Peer through the Gateway's platform mapping and use that user's own platform credential; interactive Agents likewise forward their own plaintext account. Gateway requires the MCP management controller: an administrator registers and connects endpoints there. `nativeAllowedTools` configures non-MCP coordination tools; managed MCP permissions cannot be bypassed by adding names to that list. User credentials are forwarded only to the current platform origin, and a connection mounts when an Agent is next created or restored.

All private requests require a platform-specific inbound Bearer token. Chat and other user-initiated routes also require a plaintext `user`; history GET and cancellation may instead recover the account from the current platform's persisted session owner, while permission keeps its unique-request owner fallback. Recovered accounts are revalidated through MCP, and unknown or cross-platform ownership fails closed. Native history detail returns top-level `status`, `sessionId`, `title`, `header`, `live`, `resumable`, ordered `messages`, `eventCount`, and `continueHint`. `live` defaults to `true` for SCMMS compatibility. Messages use `user`, `assistant`, `tool_call`, and `tool_result` roles with raw event sequence and timestamps; assistant reasoning, tool arguments and tool results remain available only to the authorized session owner. The continuation hint carries the verified plaintext account. For `includeEvents=1`, the response also contains sanitized `final`/`tool`/`status` events without runtime context. Legacy history retains its existing response. Gateway calls that platform's `/mcp` with its own MCP Bearer token and the same `user`; no identity callback, decryption key or subject hash is used. `ExternalUserIds` persists stable uids for `platformId:username` beside `historyPath`. Legacy unscoped SCMMS mappings are retained for SCMMS only and are never inherited by another platform. `consoleAdminUsers` lists the login names granted console management in place of a platform-supplied flag.

`localPlatformUsers` explicitly maps each DSH-local username to its platform login. Native browser execution uses that authenticated mapping and the same platform-scoped uid used for the external account, so a session created by either entry can continue through the other. Persisted sessions owned by a mapped local uid or its legacy `dsh-local:*` uid restore through the same local delegation instead of requiring an external platform login; unmapped external owners keep the strict verified-delegation guard. Managed `run_script` calls require DSH native approval before MCP execution; read-only queries do not create approval requests. API, browser and platform permission-card decisions complete the same native approval request and produce one audit outcome.

Each platform workspace is created or reused only after its authenticated interaction. Its title comes from that platform connection's `workspaceName`; later authenticated interactions synchronize renamed titles without moving history. Missing, ambiguous or disabled credentials fail closed. Native browser sessions may select only presets admitted by the current platform and registered by the operations agent controller, and always retain delegated MCP/tool restrictions.

`src/browser-auth/platform-browser-session.ts` exchanges browser identities. `src/session-adapter/` handles chat admission, prompt observation, SSE events and history projection. `src/approval-integration/` projects native approval and tool events for the external API. These internal modules are not a separate runtime engine. Native Agent setup, execution guards, persona and session ownership belong to the agent controller diagnosis entry. Console presentation and management action definitions belong to the console access entry. Session formats, ownership paths and HTTP contracts remain unchanged; MCP management stays independent.

## Coding conventions

Gateway TypeScript follows the company JavaScript rules: two-space indentation, single quotes, semicolons, braced control statements, and a 100-column code limit. Use descriptive named functions for multi-step business handlers; retain short framework callbacks when lexical `this` or contextual typing is needed. Existing module filenames follow repository conventions. Gateway-specific Oxlint overrides and executable contract tests enforce these rules without changing other packages.

`pnpm exec tsx scripts/run-oxlint.ts packages/gateway scripts/oxlint-contract.spec.ts`

## Ownership and setup

Gateway owns external authentication, platform credential forwarding, HTTP/SSE projection, native approval API adaptation and browser-ticket transport. Diagnosis persona, delegated Agent execution and native ownership belong to the agent controller diagnosis entry; public console HTML and management actions belong to the console access entry. No management CRUD or console rendering is implemented here.

Anonymous visitors see the native DSH shell with no API or conversation access. Platform setup remains available independently; authenticated platform admission is required for operations capabilities.
