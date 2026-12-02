---
kind: upgrade-guide
description: "Platform diagnosis uses native sessions and MCP management instead of the Gateway ACP executor."
---

# Native Platform Diagnosis and Managed MCP

English | [中文](guide.zh.md)

## Change

Gateway diagnosis always uses DSH native sessions. The Gateway ACP executor and its package entry points are removed. Historical ACP transcripts remain readable but cannot resume execution. MCP endpoints must be connected through MCP management; Gateway no longer constructs a private MCP client.

## Migration

1. Remove `nativeExecutionEnabled`, `mcpServerName`, `mcpPath`, `dshRoot`, `acpPatchPath` and `permission` from Gateway configuration. Remove references to the Gateway `delegated-acp`, `tool-policy` entry points and `delegation-policy.patch.yml`. Generic DSH ACP support is unchanged.
2. Compose the AIOps MCP controller beside Gateway. Register and connect endpoints through MCP management. The controller persists enabled names beside its settings and restores them during Gateway startup. Do not place user credentials in those files.
3. Use `nativeAllowedTools` only for non-MCP coordination tools. Managed MCP tools follow the controller's live connection guard. Only endpoints matching the trusted platform origin receive the admitted user credential.
4. Keep historical transcript files and native ownership/receipt files. Start a new diagnosis instead of resuming an ACP transcript. Server execution mode is fixed; the retired permission endpoint returns HTTP 409.
5. Verify a new diagnosis, a second turn, per-user MCP authorization, and disconnecting a server. Existing Agent mounts must stop executing its tools immediately; newly enabled connections mount on the next Agent creation or restoration.
