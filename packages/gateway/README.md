---
description: "Bearer-authenticated platform Gateway for diagnosis, history, approval forwarding, and health checks."
kind: "package-reference"
---

# @deepseek-ai/dsh-gateway

English | [中文](README.zh.md)

## Summary

HTTP integration boundary for external platforms. The Gateway authenticates service callers, assigns a non-owner user Peer, and dispatches diagnosis, history, statistics, permission answers, cancellation, and approval forwarding. Native diagnosis business rules belong to the agent controller; `src/browser-auth/`, `src/session-adapter/` and `src/solution-integration/` contain browser authentication, session protocol adaptation and solution forwarding respectively. Management CRUD belongs to the individual AIOps controllers.

## Use this package

Mount on an isolated WebServer through a deployment patch. Configure `platformOrigin`, `gatewayAuthTokens`, workspace and history paths, and the upstream service credential. Keep credentials in deployment configuration, never in browser code or conversation records.

`GET /health` probes the configured platform health endpoint and needs no authentication. Private routes require `Authorization: Bearer <gateway-token>` and an external subject: chat reads JSON `user`; all other routes read `X-SCMMS-User`. The service caller is responsible for authenticating and sealing the subject. Gateway validates the opaque subject through the configured identity callback; upstream MCP enforces current user permissions.

Private routes under `/api/aiops/` are `chat`, `permission`, `cancel`, `sessions`, `overview`, `session`, and `mode`, plus `solutions/:id/approve`, `solutions/:id/reject`, and `solutions/:id/executions`. Chat emits SSE. The platform must enforce the initiating user's permissions for MCP and solution operations, using the forwarded service credential and subject.

All diagnoses use DSH native sessions. Creation is limited to the configured workspace; prompt, cancel, page, follow and projections require ownership. Gateway grants no owner rights. Historical ACP transcripts remain readable but cannot execute or resume; start a new native diagnosis to continue. Native receipts and ownership are atomically persisted beside `historyPath`.

`gatewayUserIdleTimeoutMs` defaults to eight hours. Active HTTP requests, including SSE turns, retain the user pool. The idle timer starts only after all requests settle. Idle eviction and plugin disposal release user resources; unloading removes the authorization policy. This is resource retention, not a platform login renewal policy. Native execution revalidates the credential associated with the exact HTTP or browser Peer; another login sharing the same numeric user id cannot supply its credential.

When platform settings are composed, the Gateway matches its trusted `platformOrigin` to exactly one configured login endpoint and uses that platform name as its workspace title. It synchronizes renamed titles on the next authenticated interaction, preserving workspace identity and history. Unmatched or ambiguous origins are rejected; client-supplied names never select a platform. Separate platform instances still require isolated workspace and history paths.

## Model Experience

The native runtime contributes the operations persona. MCP capabilities come exclusively from MCP management and remain subject to its live execution guard and upstream user authorization.

### KV Cache effect

Gateway adds no prompt prefix. The operations runtime determines model-visible instructions and cache effects. Credentials travel in transport headers, not model context.

## Known Limitations and Deferred Work

- The old `/console` entry is replaced by backend-only `POST /api/aiops/browser-session`. The platform backend sends its Gateway Bearer credential and opaque user subject, receives a one-use `/platform-entry` URL, and opens that URL in the browser. The operations runtime owns HttpOnly browser sessions and `/platform-auth/*` on the primary Web listener. Browser code never receives a service token.
- Configure `identityPath` to verify subjects through the platform with the service credential and `X-SCMMS-User`; the returned uid, username, role and manageConsole capability determine admission. Configure `browserTarget` to enable the browser bridge. SCMMS provides a session-authenticated backend proxy and validates the opaque grant, originating login, account status and current permissions on callbacks. Build and fixture tests do not establish deployed compatibility.
- Native session deletion is not available. The execution mode is fixed by the server; the retired ACP permission endpoint returns HTTP 409.
- Passing tests or health checks does not establish login, diagnosis, approval, execution-result, or fault-closure acceptance. Complete those scenarios before rollout.

## Source and delivery

Source lives in `packages/gateway`. Generated `lib`, dependencies, caches, staging trees, and offline archives are not source. The Gateway bundle includes its internal runtime; the offline dependency closure does not require a separate diagnosis-runtime package. Regenerate a source snapshot before building a new delivery; reusing an old workspace does not synchronize source changes.

## Platform configuration

Each Gateway instance binds one trusted platform configuration. `workspaceName` defaults to 平台运维. Gateway requires the MCP management controller: an administrator registers and connects endpoints there. No Gateway MCP address, server name or ACP patch config is used. `nativeAllowedTools` configures non-MCP coordination tools; managed MCP permissions cannot be bypassed by adding names to that list. User credentials are forwarded only to endpoints matching the trusted platform origin. Newly enabled connections mount when an Agent is next created or restored; disconnecting revokes existing mounts immediately.

`identityPath` defaults to /api/aiops/identity and cannot be empty. All private requests require a verified numeric uid; no username exceptions or subject hashes grant admission. User history and ownership remain local to this instance. Separate platforms require independent history paths, workspaces, configuration and instances; this is not a shared multi-platform router. The existing deployment retains its MCP name for tool compatibility; its workspace title follows the matched platform configuration without changing history placement.

`identityMode` selects the subject validation strategy. The default `endpoint` uses the platform identity callback above. `mcp` targets platforms that expose only `/mcp` and `/api/aiops/health`: Gateway decrypts the sealed subject with `userSubjectKey` (the platform `mcp_user_subject_key`) to recover the login name, then confirms current account validity through a JSON-RPC `initialize` call to `platformMcpPath` (default `/mcp`) using the platform bearer token and the same subject. Login names receive stable local uids persisted in `external-user-ids.json` beside `historyPath`, so history and ownership survive subject rotation. `role` stays 0 because the platform exposes no role lookup, and `consoleAdminUsers` lists the login names granted console management in place of a platform-supplied `manageConsole` flag.


The workspace is created or reused only after an authenticated platform interaction. Its title comes from the persisted platform integration entry whose login URL origin matches this instance's trusted `platformOrigin`; later authenticated interactions synchronize renamed titles without moving history. Missing or ambiguous configured origins fail closed. Native browser sessions may select only presets registered by the operations agent controller, and always retain delegated MCP/tool restrictions.

`src/browser-auth/platform-browser-session.ts` exchanges browser identities. `src/session-adapter/` handles chat admission, prompt observation, SSE events and history projection. `src/solution-integration/` forwards completed diagnoses and persists solution receipts. These internal modules are not a separate runtime engine. Native Agent setup, execution guards, persona and session ownership belong to the agent controller diagnosis entry. Console presentation and management action definitions belong to the console access entry. Session formats, ownership paths and HTTP contracts remain unchanged; MCP management stays independent.

## Coding conventions

Gateway TypeScript follows the company JavaScript rules: two-space indentation, single quotes, semicolons, braced control statements, and a 100-column code limit. Use descriptive named functions for multi-step business handlers; retain short framework callbacks when lexical `this` or contextual typing is needed. Existing module filenames follow repository conventions. Gateway-specific Oxlint overrides and executable contract tests enforce these rules without changing other packages.

`pnpm exec tsx scripts/run-oxlint.ts packages/gateway scripts/oxlint-contract.spec.ts`

## Ownership and setup

Gateway owns external authentication, platform credential forwarding, HTTP/SSE projection, solution forwarding and browser-ticket transport. Diagnosis persona, delegated Agent execution and native ownership belong to the agent controller diagnosis entry; public console HTML and management actions belong to the console access entry. No management CRUD or console rendering is implemented here.

Anonymous visitors see the native DSH shell with no API or conversation access. Platform setup remains available independently; authenticated platform admission is required for operations capabilities.
