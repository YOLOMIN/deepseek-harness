---
description: "MCP server management for the Platform operations console: Nacos MCP-registry listing merged with live connect state, dynamic mcp-client mount/dispose over the aiopsMcp namespace."
kind: "package-reference"
---

# @deepseek-ai/dsh-aiops-mcp-controller

English | [中文](README.zh.md)

## Summary

Mount MCP server management for the Platform operations console. The controller lists servers from the deployment's Nacos MCP registry read surface (`/v0/servers`), merges each row with the live connection state, and connects/disconnects servers through the `aiopsMcp` Remote namespace. Connecting approves the endpoint after initialize and tools/list. Explicit console connection, registration and settings tests resolve the current Remote Peer through the Gateway's platform identity mapping, never a browser-supplied username; only startup restore and other background work use the reserved management account. The controller mounts `dsh-mcp-client` only in an admitted Agent scope, using that user's credential for the trusted platform origin. Sequential and concurrent mounts for the same Agent, server and connection share one client; different Agents retain independent mounts, and changed connections replace the old client before mounting the new one. It never publishes a shared privileged Host client. Disconnecting immediately revokes those mounts and the execution guard.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount `@deepseek-ai/dsh-aiops-mcp-controller` in the Web composition (see `aiops.patch.yml`). Configuration fields: `registryOrigin` (required, e.g. `http://registry.example.test:9080`), `namespaceId` (default `public`), `authToken` (default empty; bearer token attached when connecting), `consoleOrigin`/`consoleUsername`/`consolePassword` (Nacos console account for register/unregister writes), `settingsPath` (default `~/.dsh/aiops-mcp-registry.json`), `requestTimeoutMs` (default 15000), `consoleTimeoutMs` (default 60000; console writes run slower under load). The console queries through `ctx.remote.aiopsMcp.list`, reads one server through `detail`, connects/disconnects by server name, and registers new servers through `register` (the endpoint is handshaken to discover its tools before the console API write) / `unregister`. The registry dialog and the invocation switch read/write through `getSettings`/`saveSettings`; overrides persist beside the DSH user root and apply on save. Switching invocation off disconnects every live server and refuses new connections. The class declares `inject: ['tools']` because a dynamically mounted mcp-client child plugin can only resolve services visible through this context.

## Model Experience

Indirect: connected servers publish `mcp__<serverName>__<tool>` tools into admitted Agent scopes, and the model-facing tool list changes accordingly; this package never constructs model input itself.

#### KV Cache effect

Connecting or disconnecting a server changes the available tool list of later turns; session-initial prompts are unaffected.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Explicitly enabled connection names persist in `<settingsPath>.connections.json`; Gateway startup restores them through registry lookup and handshake. Credentials remain in settings. Changing registry, namespace or endpoint credentials disconnects existing capabilities and requires explicit reconnection.
- Newly connected servers attach when an Agent is created or restored. Disconnecting and disabling invocation revoke existing mounts immediately; reconnect before the next diagnosis turn. A service-only startup handshake rejected with HTTP 401 remains enabled but disconnected until Agent setup retries with the verified user subject; other startup verification failures still fail closed.
- Tool lists are observed at connect time or during user-scoped Agent setup; a pending or never-connected server shows no tools in the detail dialog.
- Register/unregister writes go through the Nacos console admin API (`POST|DELETE /v3/console/ai/mcp`) with the configured console account.

<a id="dev-note"></a>
### Dev Note

The registry surface rejects `limit > 100` (`server limit match`), so the controller fetches one 100-row page and pages locally. The fork emits `null://` URL schemes when the endpoint protocol is unset; the controller normalizes them to `http://`. The wire method names avoid `install`/`remove`, which RemoteNamespaceService reserves.

`consoleOrigin` has no deployment-specific default. Set it explicitly in the deployment patch or the MCP settings before testing console login or registering/unregistering servers. Saved UI overrides take precedence over the deployment patch. Example domains are placeholders only and are never connection fallbacks.

Endpoints may return no tools during the service-only connection probe. Agent setup repeats discovery with the verified user credential for the trusted origin; upstream per-user permissions still determine the actual callable catalog.
